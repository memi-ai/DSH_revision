/**
 * Sidebar squares — 人格广场 + 技能广场, as a browser-half dsh plugin.
 *
 * This file ships as a prebuilt `window.__ModuleLoader__.load` bundle instead of
 * a tsdown output, because a client bundle is a *deployment artifact*: the
 * browser loads exactly these bytes, and the module loader only requires the
 * documented factory/export shape. Writing it by hand keeps the mods out of the
 * repository's client build graph (`tsconfig.client.json`, per-package
 * `tsdown.config.ts`, the client aggregate gate) while producing the same
 * contract those projects produce.
 *
 * Styling uses the host's own design tokens (`src/styles/design-platform.css` in
 * `ui-theme`) rather than literal colours, so both the light and the dark theme
 * render correctly. Note that `--dsw-alias-brand-primary` is *neutral* by design
 * (near-black in light, near-white in dark) — the coloured accent is
 * `--dsw-alias-state-business-primary`, which is DeepSeek blue.
 *
 * Data comes from same-origin routes owned by the host-side mods, not from a
 * remote API:
 *   GET  /mods/personas          → the catalogue plus the current selection
 *   POST /mods/persona           → switch persona; the host fires system-prompt/change
 *   POST /mods/persona/create    → add a user-authored persona
 *   POST /mods/persona/delete    → remove a user-authored persona
 *   GET  /mods/skills?q=         → Tencent SkillHub, proxied server-side
 *   GET  /mods/skills/installed  → skills present in the host's skill root
 *   POST /mods/skills/install    → write a skill into that root
 *   POST /mods/skills/uninstall  → remove one this mod installed
 *
 * @module dsh-mods/ui-squares/client
 */

window.__ModuleLoader__.load({
  id: `dsh-mods-ui-squares`,
  factory: require => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: `Module` })

    var React = require('react')

    var PERSONA_PANEL = 'mods-persona-square'
    var SKILL_PANEL = 'mods-skill-square'

    // Design tokens from ui-theme. Each keeps a literal fallback so a host that
    // renames a token degrades to something legible instead of to `inherit`.
    var TOKEN = {
      card: 'var(--dsw-alias-bg-layer-2, transparent)',
      layer3: 'var(--dsw-alias-bg-layer-3, transparent)',
      text: 'var(--dsw-alias-label-primary, inherit)',
      text2: 'var(--dsw-alias-label-secondary, inherit)',
      text3: 'var(--dsw-alias-label-tertiary, inherit)',
      border: 'var(--dsw-alias-border-l2, rgba(127,127,127,.24))',
      borderStrong: 'var(--dsw-alias-border-l3, rgba(127,127,127,.4))',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,.1))',
      accent: 'var(--dsw-alias-state-business-primary, #4d6bfe)',
      success: 'var(--dsw-alias-state-success-primary, #12a150)',
      error: 'var(--dsw-alias-state-error-primary, #e5484d)',
      radius: 'var(--dsw-radius-md, 10px)',
      radiusSm: 'var(--dsw-radius-sm, 8px)',
    }

    /** A token colour at low opacity, for tinted surfaces behind glyphs and pills. */
    function tint(token, percent) {
      return 'color-mix(in srgb, ' + token + ' ' + percent + '%, transparent)'
    }

    var h = React.createElement

    /** Fetch JSON from a same-origin mods route. */
    function getJson(url, init) {
      return fetch(url, Object.assign({ credentials: 'include', headers: { accept: 'application/json' } }, init))
        .then(function (response) {
          return response.json().then(function (body) {
            return { ok: response.ok, body: body }
          })
        })
    }

    /** POST a JSON body to a same-origin mods route. */
    function postJson(url, payload) {
      return getJson(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
    }

    /** Mirror of the host's skill-directory naming, so card state matches disk. */
    function skillName(input) {
      var slug = String(input || '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 48)
      return slug
    }

    /** Shared page chrome: title, subtitle, scrollable body. */
    function Page(props) {
      return h('div', {
        style: {
          height: '100%',
          overflowY: 'auto',
          padding: '22px 26px 36px',
          color: TOKEN.text,
          boxSizing: 'border-box',
        },
      },
        h('div', { style: { marginBottom: 14, display: 'flex', alignItems: 'flex-start', gap: 12 } },
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { fontSize: 19, fontWeight: 600, lineHeight: '27px', letterSpacing: '-0.01em' } }, props.title),
            props.subtitle
              ? h('div', { style: { marginTop: 3, fontSize: 13, lineHeight: '19px', color: TOKEN.text2 } }, props.subtitle)
              : null,
          ),
          props.action || null,
        ),
        props.note
          ? h('div', {
            style: {
              marginBottom: 14,
              padding: '8px 11px',
              borderRadius: TOKEN.radiusSm,
              background: tint(TOKEN.accent, 8),
              border: '1px solid ' + tint(TOKEN.accent, 24),
              fontSize: 12,
              lineHeight: '18px',
              color: TOKEN.text2,
            },
          }, props.note)
          : null,
        props.children,
      )
    }

    /** A bordered card that highlights on hover. */
    function Card(props) {
      var hovered = React.useState(false)
      var isHovered = hovered[0]
      var setHovered = hovered[1]
      var accented = props.active === true
      return h('div', {
        onMouseEnter: function () { setHovered(true) },
        onMouseLeave: function () { setHovered(false) },
        style: {
          position: 'relative',
          border: '1px solid ' + (accented ? TOKEN.accent : (isHovered ? TOKEN.borderStrong : TOKEN.border)),
          background: accented ? tint(TOKEN.accent, 7) : TOKEN.card,
          borderRadius: TOKEN.radius,
          padding: '12px 14px',
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          minWidth: 0,
        },
      }, props.children)
    }

    /** Rounded glyph badge, tinted with the accent so cards are not monochrome. */
    function Glyph(props) {
      return h('span', {
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: 30,
          height: 30,
          borderRadius: TOKEN.radiusSm,
          background: tint(TOKEN.accent, 14),
          fontSize: 16,
          lineHeight: '30px',
          flex: 'none',
        },
      }, props.children)
    }

    /** Small pill used for counts, categories and state. */
    function Pill(props) {
      var tone = props.tone || 'muted'
      var colour = tone === 'accent' ? TOKEN.accent : (tone === 'success' ? TOKEN.success : TOKEN.text3)
      var border = tone === 'muted' ? TOKEN.border : tint(colour, 30)
      var background = tone === 'muted' ? 'transparent' : tint(colour, 12)
      return h('span', {
        style: {
          display: 'inline-block',
          padding: '1px 7px',
          borderRadius: 999,
          border: '1px solid ' + border,
          background: background,
          fontSize: 11,
          lineHeight: '16px',
          color: colour,
          whiteSpace: 'nowrap',
        },
      }, props.children)
    }

    /** Text button; `tone` picks the accent, a quiet outline, or a danger tint. */
    function Button(props) {
      var tone = props.tone || 'quiet'
      var base = tone === 'primary' ? TOKEN.accent : (tone === 'danger' ? TOKEN.error : TOKEN.text)
      var border = tone === 'primary' ? TOKEN.accent : (tone === 'danger' ? tint(TOKEN.error, 40) : TOKEN.border)
      var background = tone === 'primary' ? TOKEN.accent : (tone === 'danger' ? tint(TOKEN.error, 10) : 'transparent')
      return h('button', {
        type: 'button',
        disabled: props.disabled === true,
        onClick: props.disabled === true ? undefined : props.onClick,
        title: props.title || undefined,
        style: {
          padding: '5px 11px',
          borderRadius: TOKEN.radiusSm,
          border: '1px solid ' + border,
          background: background,
          color: tone === 'primary' ? '#fff' : base,
          fontSize: 12,
          fontWeight: tone === 'primary' ? 500 : 400,
          fontFamily: 'inherit',
          cursor: props.disabled === true ? 'default' : 'pointer',
          opacity: props.disabled === true ? 0.45 : 1,
          whiteSpace: 'nowrap',
        },
      }, props.children)
    }

    /** A labelled text field on a card surface. `field` is read back on submit. */
    function Field(props) {
      var common = {
        'data-field': props.field,
        ref: props.inputRef || undefined,
        defaultValue: props.value === undefined ? '' : props.value,
        placeholder: props.placeholder || '',
        maxLength: props.maxLength || undefined,
        style: {
          width: '100%',
          boxSizing: 'border-box',
          padding: '7px 10px',
          borderRadius: TOKEN.radiusSm,
          border: '1px solid ' + TOKEN.border,
          background: TOKEN.layer3,
          color: TOKEN.text,
          fontSize: 13,
          fontFamily: 'inherit',
          lineHeight: '19px',
          outline: 'none',
          resize: props.multiline === true ? 'vertical' : 'none',
        },
      }
      return h('label', { style: { display: 'flex', flexDirection: 'column', gap: 5, minWidth: 0 } },
        h('span', { style: { fontSize: 12, color: TOKEN.text2 } }, props.label),
        props.multiline === true
          ? h('textarea', Object.assign({ rows: 5 }, common))
          : h('input', Object.assign({ type: 'text' }, common)),
      )
    }

    /** 人格广场: the catalogue, one-click switching, and authoring new personas. */
    function PersonaSquarePage() {
      var state = React.useState({ status: 'loading', current: '', personas: [], message: '', tone: 'muted' })
      var view = state[0]
      var setView = state[1]

      var editing = React.useState(false)
      var isEditing = editing[0]
      var setEditing = editing[1]

      var busy = React.useState('')
      var busyId = busy[0]
      var setBusyId = busy[1]

      // `notice` survives the reload: a create/delete confirmation must not be
      // wiped by the refresh that follows it.
      var load = React.useCallback(function (notice) {
        getJson('/mods/personas').then(function (result) {
          if (!result.ok || !result.body || result.body.ok !== true) {
            setView({ status: 'error', current: '', personas: [], message: '读取人格目录失败', tone: 'error' })
            return
          }
          setView({
            status: 'ready',
            current: result.body.current,
            personas: result.body.personas || [],
            message: (notice && notice.message) || '',
            tone: (notice && notice.tone) || 'muted',
          })
        }).catch(function (error) {
          setView({ status: 'error', current: '', personas: [], message: String(error), tone: 'error' })
        })
      }, [])

      React.useEffect(function () { load() }, [load])

      var choose = function (id) {
        setBusyId(id)
        postJson('/mods/persona', { id: id }).then(function (result) {
          setBusyId('')
          if (!result.ok) {
            setView(Object.assign({}, view, {
              message: '切换失败：' + ((result.body && result.body.message) || '未知错误'),
              tone: 'error',
            }))
            return
          }
          load()
        }).catch(function (error) {
          setBusyId('')
          setView(Object.assign({}, view, { message: '切换失败：' + String(error), tone: 'error' }))
        })
      }

      var remove = function (persona) {
        setBusyId(persona.id)
        postJson('/mods/persona/delete', { id: persona.id }).then(function (result) {
          setBusyId('')
          if (!result.ok) {
            setView(Object.assign({}, view, {
              message: '删除失败：' + ((result.body && result.body.message) || '未知错误'),
              tone: 'error',
            }))
            return
          }
          load()
        }).catch(function (error) {
          setBusyId('')
          setView(Object.assign({}, view, { message: '删除失败：' + String(error), tone: 'error' }))
        })
      }

      // Inputs are read from the DOM on submit rather than held in controlled
      // state: automation and IME composition do not always round-trip through
      // React's onChange, and a stale controlled value would create the wrong
      // persona.
      var formRef = React.useRef(null)
      var create = function (event) {
        if (event && event.preventDefault) event.preventDefault()
        var root = formRef.current
        if (!root) return
        var read = function (key) {
          var element = root.querySelector('[data-field="' + key + '"]')
          return element && typeof element.value === 'string' ? element.value.trim() : ''
        }
        var payload = {
          label: read('label'),
          glyph: read('glyph'),
          summary: read('summary'),
          system: read('system'),
          select: true,
        }
        if (payload.label.length === 0 || payload.system.length < 4) {
          setView(Object.assign({}, view, { message: '名称和提示词都要填，提示词至少几个字。', tone: 'error' }))
          return
        }
        setBusyId('__create__')
        postJson('/mods/persona/create', payload).then(function (result) {
          setBusyId('')
          if (!result.ok) {
            setView(Object.assign({}, view, {
              message: '创建失败：' + ((result.body && result.body.message) || '未知错误'),
              tone: 'error',
            }))
            return
          }
          var persona = result.body.persona || {}
          setEditing(false)
          load({
            message: '已创建并切换到「' + (persona.label || payload.label) + '」，下一轮请求生效。',
            tone: 'success',
          })
        }).catch(function (error) {
          setBusyId('')
          setView(Object.assign({}, view, { message: '创建失败：' + String(error), tone: 'error' }))
        })
      }

      var rows = view.personas.map(function (persona) {
        var isCurrent = persona.id === view.current
        var isCustom = persona.kind === 'custom'
        return h(Card, { key: persona.id, active: isCurrent },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
            h(Glyph, null, persona.glyph || '·'),
            h('div', { style: { minWidth: 0, flex: 1 } },
              h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                h('span', { style: { fontSize: 14, fontWeight: 600 } }, persona.label),
                isCustom ? h(Pill, { tone: 'accent' }, '自定义') : null,
                isCurrent ? h(Pill, { tone: 'success' }, '使用中') : null,
              ),
              h('div', {
                style: {
                  marginTop: 1,
                  fontSize: 11,
                  color: TOKEN.text3,
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                },
              }, '/persona ' + persona.id),
            ),
            h(Button, {
              tone: isCurrent ? 'quiet' : 'primary',
              disabled: isCurrent || busyId === persona.id,
              onClick: function () { choose(persona.id) },
            }, isCurrent ? '使用中' : (busyId === persona.id ? '切换中…' : '切换')),
            isCustom
              ? h(Button, {
                tone: 'danger',
                disabled: busyId === persona.id,
                title: '删除这个自定义人格',
                onClick: function () { remove(persona) },
              }, '删除')
              : null,
          ),
          h('div', { style: { fontSize: 12, lineHeight: '18px', color: TOKEN.text2 } }, persona.summary || '（未填写简介）'),
        )
      })

      var createCard = isEditing
        ? h('div', {
          ref: formRef,
          style: {
            gridColumn: '1 / -1',
            border: '1px solid ' + tint(TOKEN.accent, 40),
            background: TOKEN.card,
            borderRadius: TOKEN.radius,
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          },
        },
          h('div', { style: { fontSize: 14, fontWeight: 600 } }, '新建人格'),
          h('div', { style: { fontSize: 12, color: TOKEN.text2, lineHeight: '18px' } },
            '提示词决定它怎么说话、先说什么。人格只改语气与侧重，不会让它跳过验证或放宽安全规则。'),
          h('div', { style: { display: 'grid', gap: 10, gridTemplateColumns: '2fr 1fr' } },
            h(Field, { field: 'label', label: '名称', placeholder: '例如：严格的技术编辑' }),
            h(Field, { field: 'glyph', label: '图标（可选）', placeholder: '🖋️', maxLength: 8 }),
          ),
          h(Field, { field: 'summary', label: '一句话简介（可选）', placeholder: '列表里显示的那行字', maxLength: 160 }),
          h(Field, {
            field: 'system',
            label: '提示词',
            placeholder: '你是一位……\n\n- 先说……\n- 不要……',
            multiline: true,
          }),
          h('div', { style: { display: 'flex', gap: 8, justifyContent: 'flex-end' } },
            h(Button, { onClick: function () { setEditing(false) } }, '取消'),
            h(Button, { tone: 'primary', disabled: busyId === '__create__', onClick: create },
              busyId === '__create__' ? '创建中…' : '创建并启用'),
          ),
        )
        : null

      return h(Page, {
        title: '人格广场',
        subtitle: view.status === 'loading'
          ? '读取中…'
          : '共 ' + view.personas.length + ' 个人格，点一下即切换，下一轮请求生效',
        action: h(Button, {
          tone: isEditing ? 'quiet' : 'primary',
          onClick: function () { setEditing(!isEditing) },
        }, isEditing ? '收起' : '＋ 新建人格'),
      },
        view.message
          ? h('div', {
            style: {
              marginBottom: 12,
              fontSize: 12,
              lineHeight: '18px',
              color: view.tone === 'error' ? TOKEN.error : (view.tone === 'success' ? TOKEN.success : TOKEN.text2),
            },
          }, view.message)
          : null,
        h('div', {
          style: { display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))' },
        }, createCard, rows),
      )
    }

    /** 技能广场: Tencent SkillHub search plus real installs into the skill root. */
    function SkillSquarePage() {
      var state = React.useState({
        status: 'idle',
        hits: [],
        installed: {},
        message: '',
        tone: 'muted',
        busy: '',
      })
      var view = state[0]
      var setView = state[1]

      var root = React.useState('')
      var skillsRoot = root[0]
      var setSkillsRoot = root[1]

      var loadInstalled = React.useCallback(function () {
        getJson('/mods/skills/installed').then(function (result) {
          if (!result.ok || !result.body || result.body.ok !== true) return
          var map = {}
          ;(result.body.installed || []).forEach(function (entry) {
            // Entries this mod installed are keyed by upstream id: slugs are only
            // unique per publisher, so two cards can share one slug. Anything
            // else (a hand-written skill in the same root) is keyed by directory.
            if (entry.ours && typeof entry.skillId === 'number' && entry.skillId > 0) {
              map['id:' + entry.skillId] = entry
            } else {
              map['name:' + entry.name] = entry
            }
          })
          setSkillsRoot(result.body.root || '')
          setView(function (previous) { return Object.assign({}, previous, { installed: map }) })
        }).catch(function () { /* listing is advisory */ })
      }, [])

      /** Resolve the installed entry for a search hit, or undefined. */
      function installedFor(installed, hit) {
        var byId = installed['id:' + hit.id]
        if (byId !== undefined) return byId
        return installed['name:' + skillName(hit.slug || hit.title)]
      }

      var run = React.useCallback(function (query) {
        setView(function (previous) {
          return Object.assign({}, previous, { status: 'loading', message: '查询中…', tone: 'muted' })
        })
        getJson('/mods/skills?q=' + encodeURIComponent(query) + '&limit=24').then(function (result) {
          if (!result.ok || !result.body || result.body.ok !== true) {
            setView(function (previous) {
              return Object.assign({}, previous, {
                status: 'error',
                hits: [],
                message: '查询失败：' + ((result.body && result.body.message) || '上游不可用'),
                tone: 'error',
              })
            })
            return
          }
          setView(function (previous) {
            return Object.assign({}, previous, {
              status: 'ready',
              hits: result.body.hits || [],
              message: '',
              tone: 'muted',
            })
          })
        }).catch(function (error) {
          setView(function (previous) {
            return Object.assign({}, previous, {
              status: 'error',
              hits: [],
              message: '查询失败：' + String(error),
              tone: 'error',
            })
          })
        })
      }, [])

      React.useEffect(function () {
        run('技能')
        loadInstalled()
      }, [])

      var inputRef = React.useRef(null)

      var submit = function (event) {
        if (event && event.preventDefault) event.preventDefault()
        // Read the DOM value rather than controlled state: typing driven by
        // automation or IME composition does not always round-trip through
        // React's onChange, and a controlled input would then search for the
        // stale state value instead of what the user sees.
        var element = inputRef.current
        var query = element && typeof element.value === 'string' ? element.value : ''
        run(query.trim())
      }

      var install = function (hit) {
        var name = skillName(hit.slug || hit.title)
        setView(function (previous) { return Object.assign({}, previous, { busy: name }) })
        postJson('/mods/skills/install', {
          slug: hit.slug,
          title: hit.title,
          summary: hit.summary,
          owner: hit.owner,
          version: hit.version,
          category: hit.category,
          id: hit.id,
        }).then(function (result) {
          if (!result.ok) {
            setView(function (previous) {
              return Object.assign({}, previous, {
                busy: '',
                message: '安装失败：' + ((result.body && result.body.message) || '未知错误'),
                tone: 'error',
              })
            })
            return
          }
          setView(function (previous) {
            return Object.assign({}, previous, {
              busy: '',
              message: '已安装「' + hit.title + '」→ ' + result.body.path,
              tone: 'success',
            })
          })
          loadInstalled()
        }).catch(function (error) {
          setView(function (previous) {
            return Object.assign({}, previous, { busy: '', message: '安装失败：' + String(error), tone: 'error' })
          })
        })
      }

      var uninstall = function (entry) {
        setView(function (previous) { return Object.assign({}, previous, { busy: entry.name }) })
        postJson('/mods/skills/uninstall', { name: entry.name }).then(function (result) {
          if (!result.ok) {
            setView(function (previous) {
              return Object.assign({}, previous, {
                busy: '',
                message: '卸载失败：' + ((result.body && result.body.message) || '未知错误'),
                tone: 'error',
              })
            })
            return
          }
          setView(function (previous) {
            return Object.assign({}, previous, {
              busy: '',
              message: '已卸载 ' + entry.name,
              tone: 'success',
            })
          })
          loadInstalled()
        }).catch(function (error) {
          setView(function (previous) {
            return Object.assign({}, previous, { busy: '', message: '卸载失败：' + String(error), tone: 'error' })
          })
        })
      }

      var rows = view.hits.map(function (hit, index) {
        var name = skillName(hit.slug || hit.title)
        var entry = installedFor(view.installed, hit)
        var stats = []
        if (hit.downloads > 0) stats.push('下载 ' + hit.downloads)
        if (hit.stars > 0) stats.push('★' + hit.stars)
        if (hit.installs > 0) stats.push('安装 ' + hit.installs)
        var summary = hit.summary.length > 220 ? hit.summary.slice(0, 220) + '…' : hit.summary
        return h(Card, { key: hit.slug || String(index), active: entry !== undefined },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 14, fontWeight: 600 } }, hit.title),
            hit.version ? h(Pill, null, 'v' + hit.version) : null,
            hit.category ? h(Pill, { tone: 'accent' }, hit.category) : null,
            hit.verified ? h(Pill, { tone: 'success' }, '已验证') : null,
          ),
          summary
            ? h('div', { style: { fontSize: 12, lineHeight: '18px', color: TOKEN.text2, whiteSpace: 'pre-wrap' } }, summary)
            : null,
          h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
            h('span', { style: { fontSize: 11, color: TOKEN.text3 } },
              hit.slug + (hit.owner ? ' · ' + hit.owner : '')),
            h('span', { style: { flex: 1 } }),
            stats.length > 0 ? h('span', { style: { fontSize: 11, color: TOKEN.text3 } }, stats.join(' · ')) : null,
            entry !== undefined
              ? h(Button, {
                tone: 'quiet',
                disabled: view.busy === entry.name,
                onClick: function () { uninstall(entry) },
              }, view.busy === entry.name ? '处理中…' : '已安装 · 卸载')
              : h(Button, {
                tone: 'primary',
                disabled: view.busy === name,
                onClick: function () { install(hit) },
              }, view.busy === name ? '安装中…' : '安装'),
          ),
        )
      })

      var installedCount = Object.keys(view.installed).length

      return h(Page, {
        title: '技能广场',
        subtitle: '数据来自腾讯 SkillHub（约 26 万技能），由本机 host 代理查询；'
          + '已在本机装 ' + installedCount + ' 个技能'
          + (skillsRoot ? '（' + skillsRoot + '）' : ''),
        note: 'SkillHub 只公开元数据，没有技能文件下载接口：点「安装」写进本机技能目录的是'
          + '发布者公开的描述，属说明型技能，不是作者的原始技能包。',
      },
        h('form', {
          onSubmit: submit,
          style: { display: 'flex', gap: 8, marginBottom: 14 },
        },
          h('input', {
            ref: inputRef,
            defaultValue: '',
            placeholder: '搜索技能，例如：pdf / 报表 / 爬虫',
            style: {
              flex: 1,
              minWidth: 0,
              padding: '8px 11px',
              borderRadius: TOKEN.radiusSm,
              border: '1px solid ' + TOKEN.border,
              background: TOKEN.card,
              color: TOKEN.text,
              fontSize: 13,
              fontFamily: 'inherit',
              outline: 'none',
            },
          }),
          h(Button, { tone: 'primary', onClick: submit }, '搜索'),
        ),
        view.message
          ? h('div', {
            style: {
              marginBottom: 12,
              fontSize: 12,
              lineHeight: '18px',
              color: view.tone === 'error' ? TOKEN.error : (view.tone === 'success' ? TOKEN.success : TOKEN.text2),
              wordBreak: 'break-all',
            },
          }, view.message)
          : null,
        h('div', {
          style: { display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))' },
        }, rows),
      )
    }

    /** Sidebar glyph for 人格广场. */
    function PersonaSquareIcon(props) {
      var size = (props && props.size) || 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('circle', { cx: 12, cy: 8, r: 3.4 }),
        h('path', { d: 'M4.6 20c.9-3.6 3.9-5.6 7.4-5.6s6.5 2 7.4 5.6' }),
      )
    }

    /** Sidebar glyph for 技能广场. */
    function SkillSquareIcon(props) {
      var size = (props && props.size) || 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('path', { d: 'M12 3.2 14.6 9l6.2.6-4.7 4.1 1.4 6.1L12 16.6 6.5 19.8l1.4-6.1L3.2 9.6 9.4 9z' }),
      )
    }

    exports.inject = ['slots']

    function apply(ctx) {
      // Panel launchers: a list id addresses the matching main panel below.
      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({
          name: 'sidebar.panellist',
          id: PERSONA_PANEL,
          order: 30,
          label: function () { return '人格广场' },
        }, PersonaSquareIcon)
      })
      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({
          name: 'sidebar.panellist',
          id: SKILL_PANEL,
          order: 31,
          label: function () { return '技能广场' },
        }, SkillSquareIcon)
      })

      // Pages: the `main` slot is keyed by panel id.
      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: PERSONA_PANEL }, PersonaSquarePage)
      })
      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: SKILL_PANEL }, SkillSquarePage)
      })
    }

    exports.apply = apply
    return module.exports
  },
})

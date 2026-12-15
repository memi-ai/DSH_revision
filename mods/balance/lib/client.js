/**
 * Balance browser half — shows the DeepSeek account balance in the row under
 * the composer, as one more pill in the composer dock
 * (`conversation.composer.dock` — the same list the 「4 轮 47 步 · 196 tok/s」
 * and cache/context readings come from), plus a 账户余额 page under settings for
 * the breakdown (total / granted / topped-up).
 *
 * Registering a dock entry by id is the app's own extension point, so the pill
 * is real React content that survives re-renders; no DOM is patched by hand.
 * Readings come from the same-origin `GET /mods/balance` route; no secret ever
 * reaches the page.
 *
 * @module dsh-mods/balance/client
 */

window.__ModuleLoader__.load({
  id: `dsh-mods-balance`,
  factory: require => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: `Module` })

    var React = require('react')
    var h = React.createElement

    var SYMBOLS = { CNY: '¥', USD: '$' }

    var TOKEN = {
      card: 'var(--dsw-alias-bg-layer-2, transparent)',
      text: 'var(--dsw-alias-label-primary, inherit)',
      text2: 'var(--dsw-alias-label-secondary, inherit)',
      text3: 'var(--dsw-alias-label-tertiary, inherit)',
      pillText: 'var(--dsw-alias-label-tertiary, #8a8a8a)',
      border: 'var(--dsw-alias-border-l2, rgba(127,127,127,.24))',
      accent: 'var(--dsw-alias-state-business-primary, #4d6bfe)',
      success: 'var(--dsw-alias-state-success-primary, #12a150)',
      warn: 'var(--dsw-alias-state-warning-primary, #c98a00)',
      error: 'var(--dsw-alias-state-error-primary, #e5484d)',
      radius: 'var(--dsw-radius-md, 12px)',
      radiusSm: 'var(--dsw-radius-sm, 8px)',
    }

    function getJson(url) {
      return fetch(url, { credentials: 'include', headers: { accept: 'application/json' } })
        .then(function (response) {
          return response.json().then(
            function (body) { return { ok: response.ok, status: response.status, body: body } },
            function () { return { ok: false, status: response.status, body: {} } },
          )
        })
    }

    function money(currency, value) {
      var amount = Number(value)
      var sym = SYMBOLS[currency] || (currency + ' ')
      return isFinite(amount) ? sym + amount.toFixed(2) : sym + String(value == null ? '—' : value)
    }

    /**
     * One reading of `/mods/balance`, shape kept flat so the pill and the
     * settings page read the same amount without a second request.
     */
    function readView(body) {
      if (body && body.ok === true && body.balances && body.balances.length > 0) {
        var balances = body.balances
        var first = balances[0]
        var text = '余额 ' + money(first.currency, first.total)
        if (balances.length > 1) text += ' +' + (balances.length - 1)
        var detail = 'DeepSeek 账户余额（' + (body.isAvailable === true ? '可用' : '余额不足') + ' · ' + (body.fetchedAt || '') + '）· 点击刷新\n'
          + balances.map(function (entry) {
            return entry.currency + ' 总 ' + money(entry.currency, entry.total)
              + '（赠送 ' + money(entry.currency, entry.granted) + ' / 充值 ' + money(entry.currency, entry.toppedUp) + '）'
          }).join('\n')
        return { text: text, title: detail, warn: body.isAvailable !== true }
      }
      return {
        text: '余额 未取到',
        title: (body && body.message) || '读取失败 · 点击重试',
        warn: true,
      }
    }

    function BalancePill() {
      var state = React.useState({ text: '余额 …', title: 'DeepSeek 账户余额 · 点击刷新', warn: false })
      var view = state[0]
      var setView = state[1]

      var load = React.useCallback(function (fresh) {
        getJson('/mods/balance' + (fresh === true ? '?fresh=1' : '')).then(function (result) {
          if (result.ok && result.body && result.body.ok === true) setView(readView(result.body))
          else setView(readView(result.body || { ok: false, message: '读取失败（HTTP ' + result.status + '）' }))
        }).catch(function (error) {
          setView({ text: '余额 离线', title: String(error), warn: true })
        })
      }, [])

      React.useEffect(function () {
        load(false)
        var timer = setInterval(function () {
          if (typeof document !== 'undefined' && document.hidden) return
          load(false)
        }, 60_000)
        return function () { clearInterval(timer) }
      }, [load])

      return h('button', {
        type: 'button',
        title: view.title,
        onClick: function () { load(true) },
        style: {
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          boxSizing: 'border-box',
          maxWidth: '100%',
          padding: '1px 8px',
          border: 'none',
          borderRadius: TOKEN.radiusSm,
          background: 'transparent',
          color: view.warn ? TOKEN.warn : TOKEN.pillText,
          fontSize: 'calc(var(--dsh-content-font-size-secondary, 13px) - 1px)',
          fontFamily: 'inherit',
          fontVariantNumeric: 'tabular-nums',
          lineHeight: 'inherit',
          whiteSpace: 'nowrap',
          cursor: 'pointer',
        },
      }, view.text)
    }

    // ---- settings page -------------------------------------------------------

    function Button(props) {
      var tone = props.tone || 'quiet'
      var colour = tone === 'primary' ? TOKEN.accent : TOKEN.text
      var border = tone === 'primary' ? TOKEN.accent : TOKEN.border
      return h('button', {
        type: 'button',
        disabled: props.disabled === true,
        onClick: props.disabled === true ? undefined : props.onClick,
        style: {
          padding: '5px 11px',
          borderRadius: TOKEN.radiusSm,
          border: '1px solid ' + border,
          background: tone === 'primary' ? TOKEN.accent : 'transparent',
          color: tone === 'primary' ? 'var(--dsw-alias-label-primary-foreground, #fff)' : colour,
          fontSize: 12,
          fontFamily: 'inherit',
          cursor: props.disabled === true ? 'default' : 'pointer',
          opacity: props.disabled === true ? 0.45 : 1,
          whiteSpace: 'nowrap',
        },
      }, props.children)
    }

    function BalanceSection() {
      var state = React.useState({
        status: 'loading', isAvailable: false, balances: [], message: '', fetchedAt: '',
      })
      var view = state[0]
      var setView = state[1]

      var load = React.useCallback(function (fresh) {
        setView(function (previous) {
          return Object.assign({}, previous, { status: 'loading', message: '' })
        })
        getJson('/mods/balance' + (fresh === true ? '?fresh=1' : '')).then(function (result) {
          var body = result.body || {}
          if (!result.ok || body.ok !== true) {
            setView({
              status: 'error',
              isAvailable: false,
              balances: [],
              message: body.message || ('读取失败（HTTP ' + result.status + '）'),
              fetchedAt: body.fetchedAt || '',
            })
            return
          }
          setView({
            status: 'ready',
            isAvailable: body.isAvailable === true,
            balances: body.balances || [],
            message: '',
            fetchedAt: body.fetchedAt || '',
          })
        }).catch(function (error) {
          setView({ status: 'error', isAvailable: false, balances: [], message: String(error), fetchedAt: '' })
        })
      }, [])

      React.useEffect(function () { load(false) }, [load])

      var cards = view.balances.map(function (entry) {
        var total = money(entry.currency, entry.total)
        return h('div', {
          key: entry.currency,
          style: {
            padding: '14px 16px',
            border: '1px solid ' + TOKEN.border,
            borderRadius: TOKEN.radius,
            background: TOKEN.card,
          },
        },
          h('div', { style: { fontSize: 12, color: TOKEN.text3 } }, entry.currency + ' 总余额'),
          h('div', { style: { fontSize: 30, fontWeight: 650, letterSpacing: '-0.01em', lineHeight: '38px', color: TOKEN.text } }, total),
          h('div', { style: { display: 'flex', gap: 18, marginTop: 4, fontSize: 12, color: TOKEN.text2 } },
            h('span', null, '赠送 ' + money(entry.currency, entry.granted)),
            h('span', null, '充值 ' + money(entry.currency, entry.toppedUp)),
          ),
        )
      })

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 520 } },
        h('div', { style: { fontSize: 12, lineHeight: '19px', color: TOKEN.text2 } },
          '直接读 api.deepseek.com/user/balance，用的就是当前 DEEPSEEK_API_KEY；'
          + '每 60 秒自动更新，对话框底下那排也会直接显示余额。'),
        view.status === 'loading'
          ? h('div', { style: { fontSize: 12, color: TOKEN.text3 } }, '读取中…')
          : null,
        view.message
          ? h('div', { style: { fontSize: 12, lineHeight: '19px', color: TOKEN.error } }, view.message)
          : null,
        cards.length > 0
          ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } }, cards)
          : null,
        view.status === 'ready'
          ? h('div', {
            style: {
              display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 12,
              color: view.isAvailable ? TOKEN.success : TOKEN.warn,
            },
          }, view.isAvailable ? '● 账户可用，可以继续调用' : '● 余额不足，可能无法继续调用')
          : null,
        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
          h(Button, { onClick: function () { load(true) }, disabled: view.status === 'loading' }, view.status === 'loading' ? '刷新中…' : '刷新'),
          view.fetchedAt
            ? h('span', { style: { fontSize: 11, color: TOKEN.text3 } }, '更新于 ' + view.fetchedAt)
            : null,
        ),
      )
    }

    exports.inject = ['slots']

    function apply(ctx) {
      // One more pill in the composer dock, next to the activity / usage ones.
      ctx.slots.inject('conversation.composer.dock', function () {
        return ctx.slots.register({
          name: 'conversation.composer.dock',
          id: 'mods-balance',
          order: 2,
        }, BalancePill)
      })
      // A settings tab, same mechanism as the 外观 / 魔改总览 pages: appended
      // through `settings.section`, never replacing a first-party component.
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'mods-balance',
          order: 62,
          label: function () { return '账户余额' },
        }, BalanceSection)
      })
    }

    exports.apply = apply
    return module.exports
  },
})

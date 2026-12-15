/**
 * Skin browser half — paints a whole-app palette by overriding custom properties.
 *
 * The app's entire palette is `--dsw-alias-*` custom properties declared on
 * `body` (light) and `body[data-ds-dark-theme]` (dark) by
 * `packages/client/ui-theme/src/styles/design-platform.css`. A skin is one
 * `<style>` element appended after that sheet, re-declaring the same properties;
 * because the cascade resolves equal specificity by document order, the skin wins
 * without `!important`, and no component CSS is touched or copied.
 *
 * Consequences worth stating:
 *   - a skin can only change colour, radius and brand font — never behaviour, so
 *     a bad palette cannot break the app;
 *   - every skin ships both a light and a dark block, so the app's own
 *     light/dark toggle still does something while a skin is active;
 *   - removing the element restores the factory look exactly.
 *
 * `factory` emits no CSS at all: that is the "off" position.
 *
 * @module dsh-mods/skin/client
 */

window.__ModuleLoader__.load({
  id: `dsh-mods-skin`,
  factory: require => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: `Module` })

    var React = require('react')

    var PANEL = 'mods-skin'
    var STYLE_ID = 'dsh-mods-skin'

    var h = React.createElement

    // Design tokens the skin panel itself uses. Read from the live document, so
    // the panel recolours together with the rest of the app.
    var TOKEN = {
      card: 'var(--dsw-alias-bg-layer-2, transparent)',
      text: 'var(--dsw-alias-label-primary, inherit)',
      text2: 'var(--dsw-alias-label-secondary, inherit)',
      text3: 'var(--dsw-alias-label-tertiary, inherit)',
      border: 'var(--dsw-alias-border-l2, rgba(127,127,127,.24))',
      borderStrong: 'var(--dsw-alias-border-l3, rgba(127,127,127,.4))',
      accent: 'var(--dsw-alias-state-business-primary, #4d6bfe)',
      success: 'var(--dsw-alias-state-success-primary, #12a150)',
      error: 'var(--dsw-alias-state-error-primary, #e5484d)',
      radius: 'var(--dsw-radius-md, 12px)',
      radiusSm: 'var(--dsw-radius-sm, 8px)',
    }

    function tint(token, percent) {
      return 'color-mix(in srgb, ' + token + ' ' + percent + '%, transparent)'
    }

    /**
     * Palettes. Declarations only — the wrapper selector is added by
     * {@link styleText}. `light` is painted under `body`, `dark` under
     * `body[data-ds-dark-theme]`, so the app's own theme toggle keeps working.
     */
    var SKINS = [
      {
        id: 'factory',
        label: '出厂',
        glyph: '○',
        summary: 'dsh 原样，不加任何覆盖。',
        swatch: ['#FFFFFF', '#4D6BFE'],
        light: '',
        dark: '',
      },
      {
        id: 'claude',
        label: 'Claude 模式',
        glyph: '🟠',
        summary: '暖象牙底 + 赤陶橙 + 衬线正文 + 窄阅读列，按 Claude 的观感复刻。',
        swatch: ['#F5F2EB', '#D97757'],
        radius: '--dsw-radius-sm: 9px; --dsw-radius-md: 12px; --dsw-radius-lg: 16px; --dsw-radius-xl: 20px; --dsw-radius-panel: 24px; --dsw-font-family-brand: "Iowan Old Style", "Palatino Linotype", Georgia, "Songti SC", "Noto Serif SC", serif;',
        // Structural replica, not just a recolour. Every selector here is a
        // `data-*` hook the app emits for its own styling — hashed CSS module
        // names would break on the next build. `!important` is deliberate: the
        // component sheets are injected at runtime, so document order alone does
        // not guarantee these win.
        extras: `
/* Claude measure and serif prose. The font is set as a real property because
   body computes its font-family once and descendants inherit that computed
   value, so changing the variable on a subtree alone has no effect. */
[data-chat-flow] {
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Songti SC", "Noto Serif SC", serif !important;
  --dsw-font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Songti SC", "Noto Serif SC", serif !important;
  --dsh-chat-content-width: 720px;
}
[data-chat-flow] p,
[data-chat-flow] li,
[data-chat-flow] blockquote { line-height: 1.72; }
/* chrome inside a message row stays sans */
[data-chat-flow] button,
[data-chat-flow] input,
[data-chat-flow] select,
[data-chat-flow] textarea,
[data-chat-flow] code,
[data-chat-flow] pre,
[data-chat-flow] kbd {
  font-family: var(--dsh-font-family-text-default) !important;
}
/* user turn: flat, round, roomy, no hairline border */
[data-message-bubble] {
  border: 0 !important;
  border-radius: 18px !important;
  padding: 10px 16px !important;
  box-shadow: none !important;
}
/* composer: one big rounded card with a whisper of shadow */
[data-composer-card] {
  background: var(--dsw-specific-input-major) !important;
  border: 1px solid var(--dsw-alias-border-l2) !important;
  border-radius: 18px !important;
  box-shadow: 0 1px 2px rgba(30, 28, 26, 0.04), 0 4px 16px rgba(30, 28, 26, 0.05) !important;
}
/* DS-Bot shell. It paints every surface from its own --bt-* set, generated at
   runtime by JS, so the dsh tokens above never reach it — its palette comes
   from the built-in 纸张 (Paper) theme instead. The one thing worth carrying
   across is the prose face: --bt-reply-font is read first in the reply font
   stack, so the serif applies to bot replies without touching anything else. */
html body {
  --bt-reply-font: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, "Songti SC", "Noto Serif SC", serif !important;
}
`,
        light: [
          '--dsw-alias-bg-base: #F5F2EB;',
          '--dsw-alias-bg-layer-1: #FAF7F0;',
          '--dsw-alias-bg-layer-2: #FFFDF8;',
          '--dsw-alias-bg-layer-3: #EFEAE0;',
          '--dsw-alias-bg-module-platform: #EAE4D8;',
          '--dsw-alias-bg-overlay: #E6DFD2;',
          '--dsw-alias-card-fill: #FFFDF8;',
          '--dsw-alias-card-fill-hover: #F7F3EA;',
          '--dsw-alias-card-tile-fill: #FBF8F1;',
          '--dsw-alias-label-primary: #1F1E1D;',
          '--dsw-alias-label-secondary: #6B6862;',
          '--dsw-alias-label-tertiary: #928D84;',
          '--dsw-alias-brand-text: #1F1E1D;',
          '--dsw-alias-link: #BF5B2E;',
          '--dsw-alias-border-l1: rgba(60,54,44,.08);',
          '--dsw-alias-border-l2: rgba(60,54,44,.14);',
          '--dsw-alias-border-l3: rgba(60,54,44,.22);',
          '--dsw-alias-border-l4: rgba(60,54,44,.30);',
          '--dsw-alias-interactive-bg-hover: rgba(90,75,55,.07);',
          '--dsw-alias-interactive-bg-active: rgba(90,75,55,.13);',
          '--dsw-alias-state-business-primary: #D97757;',
          '--dsw-alias-button-primary-fill: #D97757;',
          '--dsw-alias-button-primary-hover: #C9663F;',
          '--dsw-alias-label-primary-foreground: #FFFDF8;',
          '--dsw-alias-scrollbar-bg-l1: rgba(60,54,44,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(60,54,44,.2);',
          '--dsw-specific-bubble: #EFE9DC;',
          '--dsw-specific-bubble-highlight: #E7DFCF;',
          '--dsw-specific-input-major: #FFFDF8;',
          '--dsw-specific-selector: #EFEAE0;',
          '--dsw-specific-menu: #FFFDF8;',
          '--dsw-specific-sidebar-fill: #F0ECE2;',
          '--dsw-specific-sidebar-nav-item-active: #E7E0D2;',
          '--dsw-specific-sidebar-nav-item-active-accent: #DECFBB;',
          '--dsw-specific-tip: #F1ECE0;',
          '--dsw-specific-login-input: #FBF8F1;',
          '--dsw-alias-markdown-inline-code: #EFE7D8;',
          '--dsw-alias-markdown-code-block: #F6F1E6;',
          '--dsw-alias-markdown-code-block-banner: #EFE7D8;',
          '--dsw-alias-markdown-code-segment-selected: #FFFDF8;',
          '--dsw-alias-markdown-code-segment-unselected: #EAE2D2;',
          '--dsw-alias-markdown-citation: #E4DAC6;',
          '--dsw-alias-markdown-tag: #EDE5D4;',
          // The ambient glow and file-type icons read the static brand ramp
          // directly, bypassing every alias token, so the palette has to reach
          // one layer lower or a teal wash survives under a warm skin.
          '--dsw-static-deepseek-50: #FBF1EA;',
          '--dsw-static-deepseek-100: #F7E3D6;',
          '--dsw-static-deepseek-200: #F2CDB8;',
          '--dsw-static-deepseek-300: #EBB394;',
          '--dsw-static-deepseek-400: #E09A76;',
          '--dsw-static-deepseek-450: #DB8F68;',
          '--dsw-static-deepseek-500: #D97757;',
          '--dsw-static-deepseek-600: #C9663F;',
          'color-scheme: light;',
        ].join(' '),
        dark: [
          '--dsw-alias-bg-base: #262624;',
          '--dsw-alias-bg-layer-1: #2B2B28;',
          '--dsw-alias-bg-layer-2: #30302E;',
          '--dsw-alias-bg-layer-3: #3A3A36;',
          '--dsw-alias-bg-module-platform: #34342F;',
          '--dsw-alias-bg-overlay: #3F3E39;',
          '--dsw-alias-card-fill: #30302E;',
          '--dsw-alias-card-fill-hover: #37372F;',
          '--dsw-alias-card-tile-fill: #34342F;',
          '--dsw-alias-label-primary: #F5F4EF;',
          '--dsw-alias-label-secondary: #B8B5AC;',
          '--dsw-alias-label-tertiary: #8C8981;',
          '--dsw-alias-brand-text: #F5F4EF;',
          '--dsw-alias-link: #E8A87C;',
          '--dsw-alias-border-l1: rgba(245,244,239,.10);',
          '--dsw-alias-border-l2: rgba(245,244,239,.18);',
          '--dsw-alias-border-l3: rgba(245,244,239,.26);',
          '--dsw-alias-border-l4: rgba(245,244,239,.34);',
          '--dsw-alias-interactive-bg-hover: rgba(245,244,239,.09);',
          '--dsw-alias-interactive-bg-active: rgba(245,244,239,.16);',
          '--dsw-alias-state-business-primary: #D97757;',
          '--dsw-alias-button-primary-fill: #C9663F;',
          '--dsw-alias-button-primary-hover: #D97757;',
          '--dsw-alias-label-primary-foreground: #262624;',
          '--dsw-alias-scrollbar-bg-l1: rgba(245,244,239,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(245,244,239,.22);',
          '--dsw-specific-bubble: #34342F;',
          '--dsw-specific-bubble-highlight: #3F3E39;',
          '--dsw-specific-input-major: #30302E;',
          '--dsw-specific-selector: #3A3A36;',
          '--dsw-specific-menu: #30302E;',
          '--dsw-specific-sidebar-fill: #22221F;',
          '--dsw-specific-sidebar-nav-item-active: #33332E;',
          '--dsw-specific-sidebar-nav-item-active-accent: #454138;',
          '--dsw-specific-tip: #34342F;',
          '--dsw-specific-login-input: #2B2B28;',
          '--dsw-alias-markdown-inline-code: #34342F;',
          '--dsw-alias-markdown-code-block: #22221F;',
          '--dsw-alias-markdown-code-block-banner: #34342F;',
          '--dsw-alias-markdown-code-segment-selected: #3A3A36;',
          '--dsw-alias-markdown-code-segment-unselected: #2E2E29;',
          '--dsw-alias-markdown-citation: #3F3E39;',
          '--dsw-alias-markdown-tag: #34342F;',
          '--dsw-static-deepseek-400: #E8A87C;',
          '--dsw-static-deepseek-450: #E3A074;',
          '--dsw-static-deepseek-500: #D97757;',
          '--dsw-static-deepseek-600: #C9663F;',
          'color-scheme: dark;',
        ].join(' '),
      },
      {
        id: 'ink',
        label: '墨韵',
        glyph: '🖌️',
        summary: '暖纸底、朱褐强调、圆角放大——像纸上的界面。',
        swatch: ['#F5F0E6', '#B0470F'],
        radius: '--dsw-radius-sm: 10px; --dsw-radius-md: 14px; --dsw-radius-lg: 18px; --dsw-radius-xl: 22px; --dsw-radius-panel: 26px; --dsw-font-family-brand: Charter, "Songti SC", "Noto Serif SC", Georgia, serif;',
        light: [
          '--dsw-alias-bg-base: #F5F0E6;',
          '--dsw-alias-bg-layer-1: #FAF6EE;',
          '--dsw-alias-bg-layer-2: #FFFCF6;',
          '--dsw-alias-bg-layer-3: #EFE8DA;',
          '--dsw-alias-bg-module-platform: #EBE2D2;',
          '--dsw-alias-bg-overlay: #E7DDCB;',
          '--dsw-alias-card-fill: #FFFCF6;',
          '--dsw-alias-card-fill-hover: #F7F1E6;',
          '--dsw-alias-card-tile-fill: #FBF6EC;',
          '--dsw-alias-label-primary: #1B1714;',
          '--dsw-alias-label-secondary: #564E45;',
          '--dsw-alias-label-tertiary: #857A6C;',
          '--dsw-alias-brand-text: #1B1714;',
          '--dsw-alias-link: #A6440D;',
          '--dsw-alias-border-l1: rgba(61,45,28,.08);',
          '--dsw-alias-border-l2: rgba(61,45,28,.16);',
          '--dsw-alias-border-l3: rgba(61,45,28,.24);',
          '--dsw-alias-border-l4: rgba(61,45,28,.32);',
          '--dsw-alias-interactive-bg-hover: rgba(90,65,35,.08);',
          '--dsw-alias-interactive-bg-active: rgba(90,65,35,.14);',
          '--dsw-alias-state-business-primary: #B0470F;',
          '--dsw-alias-button-primary-fill: #B0470F;',
          '--dsw-alias-button-primary-hover: #96400C;',
          '--dsw-alias-label-primary-foreground: #FFFCF6;',
          '--dsw-alias-scrollbar-bg-l1: rgba(61,45,28,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(61,45,28,.2);',
          // The `specific-*` layer is a second surface tier the theme keeps
          // separate from `alias-*`: the user bubble and the composer read from
          // it, so a skin that only overrides aliases leaves them factory-white.
          '--dsw-specific-bubble: #F0E7D6;',
          '--dsw-specific-bubble-highlight: #E7D9C0;',
          '--dsw-specific-input-major: #FFFCF6;',
          '--dsw-specific-selector: #EFE8DA;',
          '--dsw-specific-menu: #FFFDF8;',
          '--dsw-specific-sidebar-fill: #EFE7D8;',
          '--dsw-specific-sidebar-nav-item-active: #E5D9C4;',
          '--dsw-specific-sidebar-nav-item-active-accent: #D9C4A0;',
          '--dsw-specific-tip: #F1EADA;',
          '--dsw-specific-login-input: #FBF6EC;',
          '--dsw-alias-markdown-inline-code: #F0E5D2;',
          '--dsw-alias-markdown-code-block: #F6EEE0;',
          '--dsw-alias-markdown-code-block-banner: #EFE4D0;',
          '--dsw-alias-markdown-code-segment-selected: #FFFCF6;',
          '--dsw-alias-markdown-code-segment-unselected: #E9DFCC;',
          '--dsw-alias-markdown-citation: #E3D6BE;',
          '--dsw-alias-markdown-tag: #EDE2CE;',
          'color-scheme: light;',
        ].join(' '),
        dark: [
          '--dsw-alias-bg-base: #14100C;',
          '--dsw-alias-bg-layer-1: #191410;',
          '--dsw-alias-bg-layer-2: #1E1813;',
          '--dsw-alias-bg-layer-3: #271F18;',
          '--dsw-alias-bg-module-platform: #241C15;',
          '--dsw-alias-bg-overlay: #2A211A;',
          '--dsw-alias-card-fill: #1E1813;',
          '--dsw-alias-card-fill-hover: #261E18;',
          '--dsw-alias-card-tile-fill: #221A14;',
          '--dsw-alias-label-primary: #F3EADC;',
          '--dsw-alias-label-secondary: #C4B49E;',
          '--dsw-alias-label-tertiary: #94836C;',
          '--dsw-alias-brand-text: #F3EADC;',
          '--dsw-alias-link: #F0A470;',
          '--dsw-alias-border-l1: rgba(243,234,220,.08);',
          '--dsw-alias-border-l2: rgba(243,234,220,.16);',
          '--dsw-alias-border-l3: rgba(243,234,220,.24);',
          '--dsw-alias-border-l4: rgba(243,234,220,.32);',
          '--dsw-alias-interactive-bg-hover: rgba(243,234,220,.08);',
          '--dsw-alias-interactive-bg-active: rgba(243,234,220,.14);',
          '--dsw-alias-state-business-primary: #E8925A;',
          '--dsw-alias-button-primary-fill: #C2571A;',
          '--dsw-alias-button-primary-hover: #D96A28;',
          '--dsw-alias-label-primary-foreground: #14100C;',
          '--dsw-alias-scrollbar-bg-l1: rgba(243,234,220,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(243,234,220,.2);',
          '--dsw-specific-bubble: #221A14;',
          '--dsw-specific-bubble-highlight: #2C2118;',
          '--dsw-specific-input-major: #1E1813;',
          '--dsw-specific-selector: #271F18;',
          '--dsw-specific-menu: #1E1813;',
          '--dsw-specific-sidebar-fill: #171310;',
          '--dsw-specific-sidebar-nav-item-active: #2A211A;',
          '--dsw-specific-sidebar-nav-item-active-accent: #3A2D22;',
          '--dsw-specific-tip: #241C15;',
          '--dsw-specific-login-input: #171310;',
          '--dsw-alias-markdown-inline-code: #241C15;',
          '--dsw-alias-markdown-code-block: #1C1611;',
          '--dsw-alias-markdown-code-block-banner: #241C15;',
          '--dsw-alias-markdown-code-segment-selected: #271F18;',
          '--dsw-alias-markdown-code-segment-unselected: #1F1812;',
          '--dsw-alias-markdown-citation: #2A211A;',
          '--dsw-alias-markdown-tag: #261E17;',
          'color-scheme: dark;',
        ].join(' '),
      },
      {
        id: 'abyss',
        label: '深海',
        glyph: '🌊',
        summary: '深蓝底 + 青色强调，两个模式下都是深色。',
        swatch: ['#0A1523', '#38BDF8'],
        forceDark: true,
        radius: '--dsw-radius-sm: 9px; --dsw-radius-md: 13px; --dsw-radius-lg: 17px; --dsw-radius-xl: 21px; --dsw-radius-panel: 24px;',
        light: [
          '--dsw-alias-bg-base: #EEF3F8;',
          '--dsw-alias-bg-layer-1: #F5F9FC;',
          '--dsw-alias-bg-layer-2: #FFFFFF;',
          '--dsw-alias-bg-layer-3: #E4EBF3;',
          '--dsw-alias-bg-module-platform: #DDE6F1;',
          '--dsw-alias-bg-overlay: #D6E0EC;',
          '--dsw-alias-card-fill: #FFFFFF;',
          '--dsw-alias-card-fill-hover: #F0F5FA;',
          '--dsw-alias-card-tile-fill: #F4F8FB;',
          '--dsw-alias-label-primary: #0E1B2A;',
          '--dsw-alias-label-secondary: #44586D;',
          '--dsw-alias-label-tertiary: #6F8199;',
          '--dsw-alias-brand-text: #0E1B2A;',
          '--dsw-alias-link: #0B6E99;',
          '--dsw-alias-border-l1: rgba(16,42,67,.08);',
          '--dsw-alias-border-l2: rgba(16,42,67,.16);',
          '--dsw-alias-border-l3: rgba(16,42,67,.24);',
          '--dsw-alias-border-l4: rgba(16,42,67,.32);',
          '--dsw-alias-interactive-bg-hover: rgba(20,60,100,.07);',
          '--dsw-alias-interactive-bg-active: rgba(20,60,100,.14);',
          '--dsw-alias-state-business-primary: #0B6E99;',
          '--dsw-alias-button-primary-fill: #0B6E99;',
          '--dsw-alias-button-primary-hover: #0A627F;',
          '--dsw-alias-label-primary-foreground: #FFFFFF;',
          '--dsw-alias-scrollbar-bg-l1: rgba(16,42,67,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(16,42,67,.2);',
          'color-scheme: light;',
        ].join(' '),
        dark: [
          '--dsw-alias-bg-base: #060E18;',
          '--dsw-alias-bg-layer-1: #0A1523;',
          '--dsw-alias-bg-layer-2: #0E1C2E;',
          '--dsw-alias-bg-layer-3: #142944;',
          '--dsw-alias-bg-module-platform: #12233A;',
          '--dsw-alias-bg-overlay: #17304C;',
          '--dsw-alias-card-fill: #0E1C2E;',
          '--dsw-alias-card-fill-hover: #13253A;',
          '--dsw-alias-card-tile-fill: #112139;',
          '--dsw-alias-label-primary: #E4F1FB;',
          '--dsw-alias-label-secondary: #A3BCD2;',
          '--dsw-alias-label-tertiary: #6E88A0;',
          '--dsw-alias-brand-text: #E4F1FB;',
          '--dsw-alias-link: #67E8F9;',
          '--dsw-alias-border-l1: rgba(150,205,245,.10);',
          '--dsw-alias-border-l2: rgba(150,205,245,.18);',
          '--dsw-alias-border-l3: rgba(150,205,245,.26);',
          '--dsw-alias-border-l4: rgba(150,205,245,.34);',
          '--dsw-alias-interactive-bg-hover: rgba(150,205,245,.09);',
          '--dsw-alias-interactive-bg-active: rgba(150,205,245,.16);',
          '--dsw-alias-state-business-primary: #38BDF8;',
          '--dsw-alias-button-primary-fill: #0EA5E9;',
          '--dsw-alias-button-primary-hover: #38BDF8;',
          '--dsw-alias-label-primary-foreground: #04121F;',
          '--dsw-alias-scrollbar-bg-l1: rgba(150,205,245,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(150,205,245,.22);',
          '--dsw-specific-bubble: #10243A;',
          '--dsw-specific-bubble-highlight: #143050;',
          '--dsw-specific-input-major: #0C1A2B;',
          '--dsw-specific-selector: #14283F;',
          '--dsw-specific-menu: #0F1E31;',
          '--dsw-specific-sidebar-fill: #081120;',
          '--dsw-specific-sidebar-nav-item-active: #16263C;',
          '--dsw-specific-sidebar-nav-item-active-accent: #1D3A57;',
          '--dsw-specific-tip: #12233A;',
          '--dsw-specific-login-input: #0A1727;',
          '--dsw-alias-markdown-inline-code: #16293F;',
          '--dsw-alias-markdown-code-block: #0B1826;',
          '--dsw-alias-markdown-code-block-banner: #122742;',
          '--dsw-alias-markdown-code-segment-selected: #1A3149;',
          '--dsw-alias-markdown-code-segment-unselected: #122335;',
          '--dsw-alias-markdown-citation: #143050;',
          '--dsw-alias-markdown-tag: #16293F;',
          'color-scheme: dark;',
        ].join(' '),
      },
      {
        id: 'neon',
        label: '霓虹',
        glyph: '🟣',
        summary: '近黑底 + 紫粉强调，对比拉满，两个模式都是深色。',
        swatch: ['#0D0A16', '#C084FC'],
        forceDark: true,
        radius: '--dsw-radius-sm: 8px; --dsw-radius-md: 12px; --dsw-radius-lg: 16px; --dsw-radius-xl: 20px; --dsw-radius-panel: 24px;',
        light: [
          '--dsw-alias-bg-base: #F4F2FA;',
          '--dsw-alias-bg-layer-1: #FAF9FE;',
          '--dsw-alias-bg-layer-2: #FFFFFF;',
          '--dsw-alias-bg-layer-3: #EBE7F5;',
          '--dsw-alias-bg-module-platform: #E4DFF2;',
          '--dsw-alias-bg-overlay: #DCD6EE;',
          '--dsw-alias-card-fill: #FFFFFF;',
          '--dsw-alias-card-fill-hover: #F5F2FC;',
          '--dsw-alias-card-tile-fill: #F8F6FD;',
          '--dsw-alias-label-primary: #12101B;',
          '--dsw-alias-label-secondary: #4A4460;',
          '--dsw-alias-label-tertiary: #7A7391;',
          '--dsw-alias-brand-text: #12101B;',
          '--dsw-alias-link: #A21CAF;',
          '--dsw-alias-border-l1: rgba(46,30,80,.08);',
          '--dsw-alias-border-l2: rgba(46,30,80,.16);',
          '--dsw-alias-border-l3: rgba(46,30,80,.24);',
          '--dsw-alias-border-l4: rgba(46,30,80,.32);',
          '--dsw-alias-interactive-bg-hover: rgba(90,60,160,.07);',
          '--dsw-alias-interactive-bg-active: rgba(90,60,160,.14);',
          '--dsw-alias-state-business-primary: #7C3AED;',
          '--dsw-alias-button-primary-fill: #7C3AED;',
          '--dsw-alias-button-primary-hover: #6D28D9;',
          '--dsw-alias-label-primary-foreground: #FFFFFF;',
          '--dsw-alias-scrollbar-bg-l1: rgba(46,30,80,.06);',
          '--dsw-alias-scrollbar-hover-l1: rgba(46,30,80,.2);',
          'color-scheme: light;',
        ].join(' '),
        dark: [
          '--dsw-alias-bg-base: #08060E;',
          '--dsw-alias-bg-layer-1: #0D0A16;',
          '--dsw-alias-bg-layer-2: #120D1E;',
          '--dsw-alias-bg-layer-3: #1B1430;',
          '--dsw-alias-bg-module-platform: #171029;',
          '--dsw-alias-bg-overlay: #221737;',
          '--dsw-alias-card-fill: #120D1E;',
          '--dsw-alias-card-fill-hover: #180F29;',
          '--dsw-alias-card-tile-fill: #150F24;',
          '--dsw-alias-label-primary: #F3EEFF;',
          '--dsw-alias-label-secondary: #B7A6D9;',
          '--dsw-alias-label-tertiary: #8676AA;',
          '--dsw-alias-brand-text: #F3EEFF;',
          '--dsw-alias-link: #F472B6;',
          '--dsw-alias-border-l1: rgba(190,150,255,.12);',
          '--dsw-alias-border-l2: rgba(190,150,255,.20);',
          '--dsw-alias-border-l3: rgba(190,150,255,.28);',
          '--dsw-alias-border-l4: rgba(190,150,255,.36);',
          '--dsw-alias-interactive-bg-hover: rgba(190,150,255,.10);',
          '--dsw-alias-interactive-bg-active: rgba(190,150,255,.18);',
          '--dsw-alias-state-business-primary: #C084FC;',
          '--dsw-alias-button-primary-fill: #A855F7;',
          '--dsw-alias-button-primary-hover: #C084FC;',
          '--dsw-alias-label-primary-foreground: #08060E;',
          '--dsw-alias-scrollbar-bg-l1: rgba(190,150,255,.07);',
          '--dsw-alias-scrollbar-hover-l1: rgba(190,150,255,.24);',
          '--dsw-specific-bubble: #1A1229;',
          '--dsw-specific-bubble-highlight: #251A3C;',
          '--dsw-specific-input-major: #120D1E;',
          '--dsw-specific-selector: #1B1430;',
          '--dsw-specific-menu: #150F24;',
          '--dsw-specific-sidebar-fill: #0A0713;',
          '--dsw-specific-sidebar-nav-item-active: #201636;',
          '--dsw-specific-sidebar-nav-item-active-accent: #2C1E4A;',
          '--dsw-specific-tip: #171029;',
          '--dsw-specific-login-input: #0D0A16;',
          '--dsw-alias-markdown-inline-code: #1E1631;',
          '--dsw-alias-markdown-code-block: #100C1A;',
          '--dsw-alias-markdown-code-block-banner: #1A1230;',
          '--dsw-alias-markdown-code-segment-selected: #241A3C;',
          '--dsw-alias-markdown-code-segment-unselected: #170F28;',
          '--dsw-alias-markdown-citation: #251A3C;',
          '--dsw-alias-markdown-tag: #1E1631;',
          'color-scheme: dark;',
        ].join(' '),
      },
    ]

    /** Compose the stylesheet text for one skin. */
    /**
     * Every declaration is forced.
     *
     * The DS-Bot shell ships its own theme layer written as `html body{…}`, which
     * outranks a plain `body{…}` on specificity and silently wins the cascade.
     * Matching that selector and marking each property `!important` is what makes
     * one skin apply to both shells; without it the bot UI stays factory-coloured
     * while the plain UI is already repainted.
     */
    function harden(decls) {
      if (typeof decls !== 'string' || decls.length === 0) return ''
      return decls.replace(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g, '$1: $2 !important;')
    }

    function styleText(skin) {
      var radius = harden(skin.radius || '')
      // A `forceDark` skin paints its dark palette under both selectors. Some
      // identities only exist as dark surfaces — a pale "深海" is just a slightly
      // blue white page, which reads as no change at all.
      var lightBody = skin.forceDark === true ? skin.dark : skin.light
      var blocks = []
      if (lightBody.length > 0) blocks.push('html body { ' + radius + ' ' + harden(lightBody) + ' }')
      if (skin.dark.length > 0) blocks.push('html body[data-ds-dark-theme] { ' + radius + ' ' + harden(skin.dark) + ' }')
      // Structural layer: a skin may reshape layout, not only recolour it. These
      // rules target `data-*` hooks the app emits for styling, never hashed CSS
      // module class names, so they survive a rebuild of the app.
      if (typeof skin.extras === 'string' && skin.extras.length > 0) blocks.push(skin.extras)
      return blocks.join('\n')
    }

    /** Find the element, creating it on first use. */
    function styleElement() {
      var existing = document.getElementById(STYLE_ID)
      if (existing) return existing
      var created = document.createElement('style')
      created.id = STYLE_ID
      document.head.appendChild(created)
      return created
    }

    /**
     * Paint a skin.
     * @param id - skin id; `factory` clears the override.
     */
    function paint(id) {
      var skin = SKINS.find(function (entry) { return entry.id === id }) || SKINS[0]
      var text = styleText(skin)
      var element = styleElement()
      element.textContent = text
      if (text.length === 0) element.remove()
      // Keep the element last in <head>: a later sheet of equal specificity would
      // otherwise win the cascade for the properties we re-declare.
      else document.head.appendChild(element)
      document.documentElement.setAttribute('data-dsh-mods-skin', skin.id)
    }

    /** Fetch JSON from a same-origin mods route. */
    function getJson(url, init) {
      return fetch(url, Object.assign({ credentials: 'include', headers: { accept: 'application/json' } }, init))
        .then(function (response) {
          return response.json().then(function (body) {
            return { ok: response.ok, body: body }
          })
        })
    }

    /** Text button. */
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

    /** Two-dot colour swatch so a skin is identifiable before applying it. */
    function Swatch(props) {
      var pair = props.pair || ['#fff', '#000']
      return h('div', {
        style: {
          width: 44,
          height: 30,
          borderRadius: TOKEN.radiusSm,
          border: '1px solid ' + TOKEN.border,
          overflow: 'hidden',
          display: 'flex',
          flex: 'none',
        },
      },
        h('div', { style: { flex: 3, background: pair[0] } }),
        h('div', { style: { flex: 2, background: pair[1] } }),
      )
    }

    /** 外观: pick a skin; applying repaints the document immediately. */
    function SkinPage(props) {
      var embedded = props !== undefined && props !== null && props.embedded === true
      var state = React.useState({ status: 'loading', current: 'factory', message: '', tone: 'muted' })
      var view = state[0]
      var setView = state[1]

      React.useEffect(function () {
        getJson('/mods/skins').then(function (result) {
          if (!result.ok || !result.body || result.body.ok !== true) {
            setView({ status: 'error', current: 'factory', message: '读取皮肤列表失败', tone: 'error' })
            return
          }
          setView({ status: 'ready', current: result.body.current, message: '', tone: 'muted' })
          paint(result.body.current)
        }).catch(function (error) {
          setView({ status: 'error', current: 'factory', message: String(error), tone: 'error' })
        })
      }, [])

      var choose = function (id) {
        // Paint before the round trip: a palette switch should feel instant.
        paint(id)
        setView(function (previous) { return Object.assign({}, previous, { current: id }) })
        getJson('/mods/skin', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: id }),
        }).then(function (result) {
          if (!result.ok) {
            setView(function (previous) {
              return Object.assign({}, previous, {
                message: '保存失败：' + ((result.body && result.body.message) || '未知错误'),
                tone: 'error',
              })
            })
            return
          }
          setView(function (previous) {
            return Object.assign({}, previous, { message: '已应用，刷新页面也会保持', tone: 'success' })
          })
        }).catch(function (error) {
          setView(function (previous) {
            return Object.assign({}, previous, { message: '保存失败：' + String(error), tone: 'error' })
          })
        })
      }

      var rows = SKINS.map(function (skin) {
        var isCurrent = skin.id === view.current
        return h('div', {
          key: skin.id,
          style: {
            border: '1px solid ' + (isCurrent ? TOKEN.accent : TOKEN.border),
            background: isCurrent ? tint(TOKEN.accent, 7) : TOKEN.card,
            borderRadius: TOKEN.radius,
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
          },
        },
          h(Swatch, { pair: skin.swatch }),
          h('div', { style: { minWidth: 0, flex: 1 } },
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 7 } },
              h('span', { style: { fontSize: 14, fontWeight: 600 } }, skin.label),
              h('span', { style: { fontSize: 11, color: TOKEN.text3 } }, skin.glyph + ' ' + skin.id),
              isCurrent
                ? h('span', {
                  style: {
                    fontSize: 11,
                    padding: '1px 7px',
                    borderRadius: 999,
                    border: '1px solid ' + tint(TOKEN.success, 30),
                    background: tint(TOKEN.success, 12),
                    color: TOKEN.success,
                  },
                }, '使用中')
                : null,
            ),
            h('div', { style: { marginTop: 2, fontSize: 12, lineHeight: '18px', color: TOKEN.text2 } }, skin.summary),
          ),
          h(Button, {
            tone: isCurrent ? 'quiet' : 'primary',
            disabled: isCurrent,
            onClick: function () { choose(skin.id) },
          }, isCurrent ? '使用中' : '应用'),
        )
      })

      var body = [
        embedded
          ? null
          : h('div', { style: { marginBottom: 14 } },
            h('div', { style: { fontSize: 19, fontWeight: 600, lineHeight: '27px' } }, '外观'),
            h('div', { style: { marginTop: 3, fontSize: 13, lineHeight: '19px', color: TOKEN.text2 } },
              '只覆盖颜色与圆角，不动任何组件与行为；Claude 模式/墨韵随应用明暗开关变化，深海/霓虹自带深色'),
          ),
        view.message
          ? h('div', {
            style: {
              marginBottom: 12,
              fontSize: 12,
              color: view.tone === 'error' ? TOKEN.error : TOKEN.success,
            },
          }, view.message)
          : null,
        h('div', { style: { display: 'grid', gap: 10 } }, rows),
      ]

      // Same picker, two hosts: the sidebar panel owns its own page chrome, the
      // settings section renders into the settings card list and must not repeat
      // the title or add page padding.
      if (embedded) return h('div', null, body)
      return h('div', {
        style: { height: '100%', overflowY: 'auto', padding: '22px 26px 36px', boxSizing: 'border-box', color: TOKEN.text },
      }, body)
    }

    /** 魔改总览: one place in Settings that answers "what is on right now". */
    function OverviewSection() {
      var state = React.useState({ status: 'loading', rows: [], error: '' })
      var view = state[0]
      var setView = state[1]

      var load = React.useCallback(function () {
        Promise.all([
          getJson('/mods/personas').catch(function () { return {} }),
          getJson('/mods/skills/installed').catch(function () { return {} }),
          getJson('/mods/skins').catch(function () { return {} }),
        ]).then(function (results) {
          var personas = (results[0].body && results[0].body.personas) || []
          var currentPersona = (results[0].body && results[0].body.current) || '?'
          var persona = null
          for (var index = 0; index < personas.length; index += 1) {
            if (personas[index].id === currentPersona) persona = personas[index]
          }
          var installed = (results[1].body && results[1].body.installed) || []
          var root = (results[1].body && results[1].body.root) || ''
          var skins = (results[2].body && results[2].body.skins) || []
          var currentSkin = (results[2].body && results[2].body.current) || 'factory'
          var skin = null
          for (var index2 = 0; index2 < skins.length; index2 += 1) {
            if (skins[index2].id === currentSkin) skin = skins[index2]
          }

          setView({
            status: 'ready',
            error: '',
            rows: [
              {
                label: '当前人格',
                value: (persona ? (persona.glyph + ' ' + persona.label) : currentPersona) + '（共 ' + personas.length + ' 个）',
              },
              {
                label: '当前皮肤',
                value: (skin ? (skin.glyph + ' ' + skin.label) : currentSkin),
              },
              {
                label: '已装技能',
                value: installed.length + ' 个' + (root ? '（' + root + '）' : ''),
              },
            ],
          })
        }).catch(function (error) {
          setView({ status: 'error', rows: [], error: String(error) })
        })
      }, [])

      React.useEffect(function () { load() }, [load])

      var rows = view.rows.map(function (row) {
        return h('div', {
          key: row.label,
          style: {
            display: 'flex',
            alignItems: 'baseline',
            gap: 12,
            padding: '9px 12px',
            border: '1px solid ' + TOKEN.border,
            borderRadius: TOKEN.radiusSm,
            background: TOKEN.card,
          },
        },
          h('span', { style: { fontSize: 12, color: TOKEN.text3, minWidth: 76 } }, row.label),
          h('span', { style: { fontSize: 13, color: TOKEN.text, wordBreak: 'break-all' } }, row.value),
        )
      })

      return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { style: { fontSize: 12, lineHeight: '19px', color: TOKEN.text2 } },
          '侧边栏的人格广场 / 技能广场 / 外观来自 mods 插件，全部通过同源路由读本机状态；'
          + '人格改动只影响下一轮请求，技能装进本机目录后由技能目录热发现。'),
        view.error ? h('div', { style: { fontSize: 12, color: TOKEN.error } }, view.error) : null,
        rows,
        h('div', null, h(Button, { onClick: load }, view.status === 'loading' ? '读取中…' : '刷新')),
      )
    }

    /** Sidebar glyph for 外观. */
    function SkinIcon(props) {
      var size = (props && props.size) || 16
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
      },
        h('path', { d: 'M12 3.2a8.8 8.8 0 1 0 0 17.6c1.2 0 1.9-.9 1.9-1.8 0-1.5-1.4-1.6-1.4-2.9 0-.9.7-1.5 1.7-1.5h1.6a4.7 4.7 0 0 0 4.9-4.8c0-3.6-3.7-6.6-8.7-6.6z' }),
        h('circle', { cx: 8.4, cy: 9.2, r: 1.1 }),
        h('circle', { cx: 12, cy: 7.2, r: 1.1 }),
        h('circle', { cx: 15.6, cy: 9.2, r: 1.1 }),
      )
    }

    exports.inject = ['slots']

    function apply(ctx) {
      // Paint as soon as the plugin loads, before the panel is ever opened, so a
      // chosen skin survives reload without visiting the page.
      getJson('/mods/skins').then(function (result) {
        if (result.ok && result.body && result.body.ok === true) paint(result.body.current)
      }).catch(function () { /* unauthenticated or offline: stay factory */ })

      ctx.slots.inject('sidebar.panellist', function () {
        return ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL,
          order: 32,
          label: function () { return '外观' },
        }, SkinIcon)
      })
      ctx.slots.inject('main', function () {
        return ctx.slots.register({ name: 'main', key: PANEL }, SkinPage)
      })

      // Settings sections. `settings.section` is a keyed list the settings shell
      // renders as tabs, so these appear as first-class pages inside 设置 rather
      // than as a sidebar panel — no first-party component is replaced.
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'mods-appearance',
          order: 60,
          label: function () { return '外观' },
        }, function () { return h(SkinPage, { embedded: true }) })
      })
      ctx.slots.inject('settings.section', function () {
        return ctx.slots.register({
          name: 'settings.section',
          id: 'mods-overview',
          order: 61,
          label: function () { return '魔改总览' },
        }, OverviewSection)
      })
    }

    exports.apply = apply
    return module.exports
  },
})

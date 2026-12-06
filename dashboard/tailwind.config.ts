import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        void: 'var(--bg-void)',
        'surface-1': 'var(--bg-surface-1)',
        'surface-2': 'var(--bg-surface-2)',
        'surface-3': 'var(--bg-surface-3)',
        hairline: 'var(--border-hairline)',
        'hairline-strong': 'var(--border-hairline-strong)',
        'ink-primary': 'var(--text-primary)',
        'ink-secondary': 'var(--text-secondary)',
        'ink-muted': 'var(--text-muted)',
        qnx: 'var(--color-qnx)',
        azure: 'var(--color-azure)',
        ai: 'var(--color-ai)',
        'mode-normal': 'var(--color-normal)',
        'mode-caution': 'var(--color-caution)',
        'mode-restricted': 'var(--color-restricted)',
        'mode-stop': 'var(--color-stop)',
      },
      fontFamily: {
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        sans: ['"Inter"', 'system-ui', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        panel: '12px',
      },
      transitionTimingFunction: {
        mission: 'cubic-bezier(0.22, 1, 0.36, 1)',
      },
    },
  },
  plugins: [],
};

export default config;

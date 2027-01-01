// 皮肤 token 表：每个皮肤都是 7 阶中性 + 1 强调 + 3 语义（强调与警示同色族）
export const THEMES = {
  clean: {
    name: '极简', mode: 'light',
    vars: {
      '--paper': '#f6f7f9', '--surface': '#ffffff', '--surface-2': '#f1f3f5',
      '--line': '#e4e7eb', '--line-strong': '#c9ced6', '--ink': '#111418',
      '--muted': '#5c6470', '--muted-2': '#646c78', '--inverse': '#ffffff', '--deep': '#ffffff',
      '--accent': '#2563eb', '--accent-soft': 'rgba(37, 99, 235, 0.08)', '--accent-line': 'rgba(37, 99, 235, 0.30)',
      '--ok': '#15803d', '--warn': '#1d4ed8', '--bad': '#dc2626',
      '--sheet': '#ffffff', '--shadow-float': '0 8px 24px rgba(15, 23, 42, 0.12)',
    },
  },
  paper: {
    name: '宣纸', mode: 'light',
    vars: {
      '--paper': '#ebe7de', '--surface': '#f7f4ed', '--surface-2': '#e3ded3',
      '--line': '#d3cdc0', '--line-strong': '#b5ad9c', '--ink': '#1d1c19',
      '--muted': '#67645c', '--muted-2': '#57544d', '--inverse': '#ffffff', '--deep': '#fffdf8',
      '--accent': '#b3471a', '--accent-soft': 'rgba(179, 71, 26, 0.10)', '--accent-line': 'rgba(179, 71, 26, 0.36)',
      '--ok': '#217a4c', '--warn': '#ae5224', '--bad': '#b52b2b',
    },
  },
  porcelain: {
    name: '素白', mode: 'light',
    vars: {
      '--paper': '#e9edf2', '--surface': '#f7f9fc', '--surface-2': '#dfe5ed',
      '--line': '#ccd4de', '--line-strong': '#adb9c8', '--ink': '#161d26',
      '--muted': '#5b6878', '--muted-2': '#4b5766', '--inverse': '#ffffff', '--deep': '#ffffff',
      '--accent': '#2155d6', '--accent-soft': 'rgba(33, 85, 214, 0.10)', '--accent-line': 'rgba(33, 85, 214, 0.36)',
      '--ok': '#187c4f', '--warn': '#3e66c6', '--bad': '#c03636',
    },
  },
  obsidian: {
    name: '曜石', mode: 'dark',
    vars: {
      '--paper': '#0d0e10', '--surface': '#141517', '--surface-2': '#1b1d20',
      '--line': '#292b2f', '--line-strong': '#45484e', '--ink': '#eeeae3',
      '--muted': '#a09e98', '--muted-2': '#85837d', '--inverse': '#ffffff', '--deep': '#0a0b0d',
      '--accent': '#e9a13f', '--accent-soft': 'rgba(233, 161, 63, 0.10)', '--accent-line': 'rgba(233, 161, 63, 0.36)',
      '--ok': '#57c08a', '--warn': '#dca034', '--bad': '#e0766b',
    },
  },
  slate: {
    name: '石墨蓝', mode: 'dark',
    vars: {
      '--paper': '#0d1117', '--surface': '#141a22', '--surface-2': '#1c2530',
      '--line': '#2b3745', '--line-strong': '#45566a', '--ink': '#e8edf4',
      '--muted': '#9aa8b8', '--muted-2': '#7d8b9c', '--inverse': '#ffffff', '--deep': '#0a0e13',
      '--accent': '#5b8cff', '--accent-soft': 'rgba(91, 140, 255, 0.10)', '--accent-line': 'rgba(91, 140, 255, 0.36)',
      '--ok': '#4fb98a', '--warn': '#7aa3ff', '--bad': '#e06f6f',
    },
  },
  pine: {
    name: '松墨', mode: 'dark',
    vars: {
      '--paper': '#0d1210', '--surface': '#141b18', '--surface-2': '#1c2621',
      '--line': '#2a3730', '--line-strong': '#44574c', '--ink': '#e8efe9',
      '--muted': '#9caea3', '--muted-2': '#7e9185', '--inverse': '#ffffff', '--deep': '#0a0f0d',
      '--accent': '#c9a24a', '--accent-soft': 'rgba(201, 162, 74, 0.10)', '--accent-line': 'rgba(201, 162, 74, 0.36)',
      '--ok': '#6abf8a', '--warn': '#d8b35c', '--bad': '#d97368',
    },
  },
};

export const DEFAULT_SKIN = 'clean';
const OPTIONAL_VARS = ['--sheet', '--shadow-float'];

export const SKIN_LIST = Object.entries(THEMES).map(([id, t]) => ({ id, name: t.name, mode: t.mode }));

export function applySkin(id) {
  const theme = THEMES[id] || THEMES[DEFAULT_SKIN];
  const root = document.documentElement;
  for (const key of OPTIONAL_VARS) {
    if (!(key in theme.vars)) root.style.removeProperty(key);
  }
  for (const [key, value] of Object.entries(theme.vars)) {
    root.style.setProperty(key, value);
  }
  root.dataset.theme = THEMES[id] ? id : DEFAULT_SKIN;
  root.dataset.mode = theme.mode;
  return theme;
}

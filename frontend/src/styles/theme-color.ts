/**
 * Cor da barra do navegador (viewport.themeColor), que não aceita var(). Espelha --bg de
 * tokens.css; tokens.test.ts falha se os valores divergirem.
 */
export const THEME_COLOR = { light: '#ffffff', dark: '#212328' } as const;

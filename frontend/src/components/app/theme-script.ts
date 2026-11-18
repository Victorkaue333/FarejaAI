/*
 * Script de tema que roda no <head> antes da pintura (DESIGN §10). Fica fora do módulo
 * 'use client' para que o layout (componente de servidor) receba a string, e não uma
 * referência de cliente.
 */
export const THEME_STORAGE_KEY = 'fareja-theme';

/**
 * Aplica classe `dark`, `data-theme` e `color-scheme` no <html> antes da hidratação e segue
 * o sistema enquanto a preferência for `system`, mesmo em telas sem o botão de tema.
 */
export const themeInitScript = `(function(){var k='${THEME_STORAGE_KEY}',r=document.documentElement;try{var m=matchMedia('(prefers-color-scheme: dark)');var a=function(){var p=null;try{p=localStorage.getItem(k)}catch(e){}var d=p==='dark'||(p!=='light'&&m.matches);r.classList.toggle('dark',d);r.dataset.theme=d?'dark':'light';r.style.colorScheme=d?'dark':'light'};a();m.addEventListener('change',a)}catch(e){}})();`;

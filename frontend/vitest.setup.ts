import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

afterEach(() => {
  cleanup();
  // Rascunhos (useDraft) ficam no sessionStorage: um teste não herda o texto digitado em outro.
  sessionStorage.clear();
});

// jsdom não tem ResizeObserver; componentes Radix (Checkbox, Slider…) medem o próprio tamanho com ele.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

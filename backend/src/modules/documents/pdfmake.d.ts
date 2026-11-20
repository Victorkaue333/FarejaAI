// pdfmake 0.3 é CommonJS sem tipos publicados: só a parte usada (pdf.ts).
declare module 'pdfmake' {
  const pdfmake: {
    setFonts(fonts: unknown): void;
    setUrlAccessPolicy(cb: (url: string) => boolean): void;
    setLocalAccessPolicy(cb: (path: string) => boolean): void;
    createPdf(doc: object): { getBuffer(): Promise<Buffer> };
  };
  export = pdfmake;
}

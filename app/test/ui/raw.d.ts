// Vite `?raw` imports (used by static/admin/src/demo/load-demo.ts), for the app's tsc.
declare module '*?raw' {
  const text: string;
  export default text;
}

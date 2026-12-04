const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./MarkdownView-D9-D1bJ_.js","./index.js","./index-naABVEyD.css","./MarkdownView-CNToK3c3.css"])))=>i.map(i=>d[i]);
import{r as d,_ as u,c as p,a as m}from"./index.js";var f=d();const s={text:"#1f2328",secondary:"#1f2328",muted:"#59636e",border:"#d1d9e0",bg:"#f6f8fa",accent:"#0969da"};function y(e){return/accent/.test(e)?s.accent:/muted/.test(e)?s.muted:/text-secondary/.test(e)?s.secondary:/text/.test(e)?s.text:/border/.test(e)?s.border:/bg|background|surface|elevated/.test(e)?s.bg:null}function b(){const e=[];for(const r of[...document.styleSheets]){let n;try{n=r.cssRules}catch{continue}for(const o of[...n]){const t=o.cssText||"";/orbit-md|hljs|katex/.test(t)&&!/@font-face/.test(t)&&e.push(t)}}return e.join(`
`)}function h(e){const r=new Set([...e.matchAll(/var\((--[\w-]+)/g)].map(t=>t[1])),n=getComputedStyle(document.documentElement),o=[];for(const t of r){const a=y(t);if(a){const c=n.getPropertyValue(t).trim();o.push(`${t}: ${/^\d+\s+\d+\s+\d+$/.test(c)?g(a):a};`)}else{const c=n.getPropertyValue(t).trim();c&&o.push(`${t}: ${c};`)}}return`:root { ${o.join(" ")} }`}const g=e=>[1,3,5].map(r=>parseInt(e.slice(r,r+2),16)).join(" "),l=e=>String(e).replace(/[&<>"]/g,r=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[r]);async function x(e,r){const{default:n}=await u(async()=>{const{default:a}=await import("./MarkdownView-D9-D1bJ_.js").then(c=>c.M);return{default:a}},__vite__mapDeps([0,1,2,3]),import.meta.url),o=document.createElement("div");o.style.cssText="position:fixed;left:-10000px;top:0;width:820px;visibility:hidden;",document.body.appendChild(o);const t=p.createRoot(o);try{f.flushSync(()=>t.render(m.createElement(n,{text:e,doc:r||{},showToc:!1}))),await new Promise(i=>setTimeout(i,120));const c=(o.querySelector(".orbit-md")||o).cloneNode(!0);return c.querySelectorAll('button, [data-export-skip], [aria-hidden="true"].orbit-md-toc').forEach(i=>i.remove()),c.outerHTML}finally{t.unmount(),o.remove()}}async function $({text:e,kind:r,title:n,doc:o}){const t=r==="markdown"?await x(e,o):`<pre class="orbit-plain">${l(e)}</pre>`,a=b();return`<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Orbit">
<title>${l(n||"Document")}</title>
<style>
${h(a)}
html { background: #fff; }
body { margin: 0 auto; max-width: 820px; padding: 48px 40px; color: ${s.text};
  font-family: Inter, -apple-system, "Segoe UI", Roboto, sans-serif; }
.orbit-md { color: ${s.text}; }
.orbit-plain { white-space: pre-wrap; font: 13px/1.6 "JetBrains Mono", ui-monospace, monospace; }
${a}
@media print { body { padding: 0; } a { color: inherit; } pre, table, img { break-inside: avoid; } }
</style>
</head>
<body>
${t}
</body>
</html>`}function v(e,r,n="text/plain"){const o=URL.createObjectURL(new Blob([r],{type:`${n};charset=utf-8`})),t=document.createElement("a");t.href=o,t.download=e,t.click(),setTimeout(()=>URL.revokeObjectURL(o),1e3)}function _(e){return String(e||"").replace(/^```[^\n]*\n([\s\S]*?)```/gm,"$1").replace(/^\s{0,3}#{1,6}\s+/gm,"").replace(/^\s*>\s?/gm,"").replace(/!\[([^\]]*)\]\([^)]*\)/g,"$1").replace(/\[([^\]]+)\]\(([^)]+)\)/g,"$1 ($2)").replace(/(\*\*|__)(.*?)\1/g,"$2").replace(/(\*|_)(.*?)\1/g,"$2").replace(/~~(.*?)~~/g,"$1").replace(/`([^`]+)`/g,"$1").replace(/^\s*[-*+]\s+\[([ xX])\]\s+/gm,(r,n)=>n===" "?"☐ ":"☑ ").replace(/^\s*[-*+]\s+/gm,"• ")}export{v as download,$ as toHtml,_ as toPlainText};

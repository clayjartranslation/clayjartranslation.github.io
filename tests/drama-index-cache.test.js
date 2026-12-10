const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const sw=fs.readFileSync('sw.js','utf8');
const origin='https://test.example';
async function fromNetworkFirst(path, online) {
 const cached=new Response('cached'), fresh=new Response('new');
 let cb,opt, reply;
 const cache={match:async()=>cached,put:async()=>{}};
 const env={location:{origin},self:{addEventListener:(e,f)=>{if(e==='fetch')cb=f}},importScripts:()=>{},URL,Response,
  fetch:async(r,o)=>{opt=o;if(!online)throw new Error('offline');return fresh},caches:{open:async()=>cache}};
 vm.runInNewContext(sw,env);
 cb({request:new Request(origin+path),respondWith:p=>reply=p,waitUntil:()=>{}});
 return [await (await reply).text(),opt?.cache];
}
(async()=>{
 const path='/audio/drama-supplement/index.json';
 assert.deepEqual(await fromNetworkFirst(path,true), ['new','no-cache'], 'read the newly published audio index before a stale copy');
 assert.deepEqual(await fromNetworkFirst(path,false), ['cached','no-cache'], 'keep the last available index offline');
 assert.deepEqual(await fromNetworkFirst('/audio/drama-supplement/drama_m/leviticus/3.opus',true), ['cached',undefined], 'keep unchanged audio cache behavior');
 console.log('Dramatized audio index is network-first and still works offline');
})().catch(e=>{console.error(e);process.exitCode=1});

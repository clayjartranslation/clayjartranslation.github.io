const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {webcrypto, createHash} = require('node:crypto');
const source = fs.readFileSync('js/app.js','utf8');
const rec = source.slice(source.includes('  const DRAMA_SUPPLEMENT =') ? source.indexOf('  const DRAMA_SUPPLEMENT =') : source.indexOf('  let recIndex ='), source.indexOf('  function nextFor('));
const hf = 'https://example.com/';
const ch = {n:36, verses:[{text:'Verified original text'}]};
const h = createHash('sha256').update(ch.verses[0].text).digest('hex').slice(0,12);
const meta = {h,d:3,v:{1:0.3}};
async function scenario({remote, local, remoteMeta, localMeta, selected='drama_m', avail=true}) {
  const calls=[];
  const req = new Map([
    [hf+'index.json',remote], ['audio/drama-supplement/index.json',local],
    [hf+'drama_m/genesis/36.json',remoteMeta],
    ['audio/drama-supplement/drama_m/genesis/36.json',localMeta],
    [hf+'am_michael/genesis/36.json',meta]
  ]);
  const vmctx={REC_BASE:hf, window:{crypto:webcrypto}, crypto:webcrypto, TextEncoder,
    settings:{narr:selected}, REC_VOICES:{drama_m:'Drama',am_michael:'Male'},
    REC_FALLBACK:{drama_m:'am_michael'}, $:()=>null, fetch:async url=>{
      calls.push(url);
      const body=req.get(url);
      return {ok:!!body,json:async()=>body};
    }};
  const {recFor,recIndexP} = vm.runInNewContext(rec+'\n;({recFor,recIndexP})', vmctx);
  await recIndexP;
  const e=recFor('genesis',ch,selected); const info=await e.promise;
  return {info,calls,plain:e.fellBack};
}
const ix=(voice,hash=h)=>({voices:{[voice]:{genesis:{36:hash}}}});
(async()=>{
  const missing=ix('am_michael'), local=ix('drama_m');
  let r=await scenario({remote:missing,local,localMeta:meta});
  assert.equal(r.info.url,'audio/drama-supplement/drama_m/genesis/36.opus','Current exact local recording should fill a remote dramatization gap');
  assert.equal(r.plain,false);
  r=await scenario({remote:{voices:{...missing.voices,...ix('drama_m').voices}},remoteMeta:meta,local,localMeta:meta});
  assert.equal(r.info.url,hf+'drama_m/genesis/36.opus','Valid existing remote recording stays the first choice');
  r=await scenario({remote:missing,local,localMeta:{...meta,h:'bad'}});
  assert.equal(r.info.url,hf+'am_michael/genesis/36.opus','Bad local sidecar must fall through to matching remote solo');
  assert.equal(r.plain,true);
  r=await scenario({remote:missing,local:ix('drama_m','stale'),localMeta:meta});
  assert.equal(r.info.url,hf+'am_michael/genesis/36.opus','Stale local text must fall through');
  assert.equal(r.calls.includes('audio/drama-supplement/drama_m/genesis/36.json'),false);
  r=await scenario({remote:missing,local:ix('am_michael'),localMeta:meta,selected:'am_michael'});
  assert.equal(r.info.url,hf+'am_michael/genesis/36.opus','Do not alter either existing solo track');
  console.log('Dramatization supplement preserves remote priority and exact text checks');
})().catch(e=>{console.error(e);process.exitCode=1});

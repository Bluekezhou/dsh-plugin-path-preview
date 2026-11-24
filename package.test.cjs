const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
test('client is loadable with DSH’s module loader and exposes its activation hook',()=>{
  let entry; vm.runInNewContext(readFileSync(require.resolve('./client.js'),'utf8'),{window:{__ModuleLoader__:{load(e){entry=e;}}}});
  const manifest=require('./package.json');assert.equal(entry.id,manifest.name);
  const plugin=entry.factory(name=>{assert.equal(name,'react');return {}});assert.equal(typeof plugin.apply,'function');
  const bundle=readFileSync(require.resolve('./client.js'),'utf8');
  for(const module of ['viewer-client','link-client','command-paths','command-client']) assert.ok(bundle.includes(readFileSync(require.resolve('./'+module+'.js'),'utf8')),module+' needs rebuild');
});

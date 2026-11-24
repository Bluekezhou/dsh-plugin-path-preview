const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = ['command-paths.js','command-client.js'].map(name => fs.readFileSync(path.join(__dirname,name),'utf8')).join('\n');
const segments = vm.runInNewContext(source + '\ncommandLineSegments');
const display = lines => Array.from(segments(lines),({text,start,spans}) => Array.from(spans,r => text.slice(r.start-start,r.end-start)));
test('multi-line shell context is preserved across TerminalBlock prompt leaves', () => {
  assert.deepEqual(display(['cat /tmp/visible <<EOF','/tmp/not-a-command','EOF']),[['/tmp/visible'],[],[]]);
  assert.deepEqual(display([`echo 'one`,'/tmp/not-a-command',`two'; cat /tmp/ok`]),[[],[],['/tmp/ok']]);
});
test('line offsets remain UTF-16 and preserve literal quoted path displays', () => {
  assert.deepEqual(display(['echo 🚀','','cat "/tmp/日报 1.log" >/tmp/output']),[[],[],['/tmp/日报 1.log','/tmp/output']]);
});

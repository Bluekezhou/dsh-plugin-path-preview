const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ranges = require('node:vm').runInNewContext(fs.readFileSync(require.resolve('./command-paths.js'), 'utf8') + '\ncommandPathRanges');
function check(command, paths) {
  const matches = Array.from(ranges(command));
  assert.deepEqual(matches.map(x=>x.path), paths);
  let copy='', end=0;
  for(const x of matches){assert.ok(x.start>=end);assert.equal(command.slice(x.start,x.end),x.path);copy+=command.slice(end,x.start)+x.path;end=x.end;}
  assert.equal(copy+command.slice(end),command);
}
test('redirections and directory arguments keep verbatim offsets',()=>{
  check('git push origin refs/tags/v3; docker tag a:3 registry.example/a:3; deploy root@host --backend tar >/tmp/ec9-321-transfer.log 2>&1 && ls /var/log/', ['/tmp/ec9-321-transfer.log','/var/log/']);
  check(`cat '/tmp/目录 a' "/tmp/第二份 b.log" </opt/a | tee /tmp/out`, ['/tmp/目录 a','/tmp/第二份 b.log','/opt/a','/tmp/out']);
});
test('ambiguous, dynamic and nonlocal tokens stay plain text',()=>{
  check('cmd ssh://host/tmp/file //server/share git@host:/tmp/log localhost:80/file refs/tags/v2 docker/image "/tmp/$name" /tmp/*.txt /tmp/a\\ b /tmp/one"two"', []);
  check('printf "%s > /tmp/not-a-token" # /tmp/comment\ncat /tmp/local', ['/tmp/local']);
  check('cat <<EOF\n/tmp/heredoc\nEOF', []);
  check('cat "/tmp/unclosed', []);
  assert.equal(ranges(' '.repeat(131073)).length,0);
});

// Reject a local build or tag pointing at another app version.
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
const read=path=>readFileSync(path,'utf8');
const version=read('VERSION').trim();
assert.match(version,/^\d+\.\d+\.\d+$/);
for (const root of ['','artifacts/api-server/','artifacts/mikro-manager/','artifacts/mockup-sandbox/']) {
 assert.equal(JSON.parse(read(root+'package.json')).version,version,root+'package.json');
}
const ui=read('artifacts/mikro-manager/src/lib/version.ts');
assert.ok(ui.includes(`APP_VERSION = "${version}"`));
assert.equal(ui.match(/version: "(.*?)",/)?.[1],version);
const date=ui.match(/APP_VERSION_DATE = "(.*?)"/)?.[1];
assert.equal(ui.match(/date: "(.*?)",/)?.[1],date);
assert.ok(read('CHANGELOG.md').includes(`## [${version}] - ${date}`));
assert.ok(read('README.md').includes(`**Version ${version}**`));
assert.ok(read('docs/windows.md').includes(`SSH Commander ${version} ready at`),'Windows Check example');
assert.ok(read('replit.md').includes('Current version: `'+version+'`'));
if(process.argv[2])assert.equal(process.argv[2],version,'image tag mismatch');
console.log(version);

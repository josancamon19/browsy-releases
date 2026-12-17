#!/bin/bash
# Ordinary desktop startup belongs only on a disposable GitHub-hosted Mac.
set -euo pipefail
[[ $# == 0 && ${GITHUB_ACTIONS:-} == true && ${RUNNER_ENVIRONMENT:-} == github-hosted &&
   ${RUNNER_OS:-} == macOS && ${RUNNER_ARCH:-} == ARM64 && ${RUNNER_TEMP:-} == /* &&
   ${HOME:-} == /* && $(uname -m) == arm64 && $(sw_vers -productVersion) == 15.* ]] || {
    echo 'The welcome panel requires a disposable GitHub-hosted macOS 15 Apple silicon desktop.' >&2
    exit 2
}
cd "$(dirname "$0")/.."
umask 077
mkdir "$RUNNER_TEMP/browsy-welcome"
# Chromium also looks for initial preferences under its bundle's product directory.
temporary=$(mktemp -d "$HOME/Library/Application Support/.browsy-welcome.XXXXXXXX")
trap 'rm -r "$temporary"' EXIT
app="$temporary/Welcome.app"
cp -cR dist/Browsy.app "$app"
plist="$app/Contents/Info.plist"
plutil -replace CFBundleIdentifier -string com.browsy.desktop.test.welcome "$plist"
plutil -replace CrProductDirName -string "${temporary##*/}/Library/Application Support/Browsy" "$plist"
for key in CFBundleDocumentTypes CFBundleURLTypes NSUserActivityTypes; do
    plutil -remove "$key" "$plist" >/dev/null 2>&1 || true
done
./scripts/link.sh "$app" -DBROWSY_VERIFY_STARTUP=1 -DBROWSY_ARC_FIXTURE=1 -Imacos tests/WelcomeDesktop.m

BROWSY_TEST_HOME="$temporary" node --input-type=module - "$app/Contents/MacOS/Browsy" <<'NODE'
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const home=process.env.BROWSY_TEST_HOME;
const profile=join(home,'Library/Application Support/Browsy');
const sidebar=join(profile,'Sidebar.json');
const sources=join(home,'Library/Application Support');
const chrome=join(sources,'Google/Chrome/Default');
mkdirSync(chrome,{recursive:true});
const url='https://example.invalid/project';
writeFileSync(join(chrome,'Bookmarks'),JSON.stringify({roots:{
  bookmark_bar:{type:'folder',name:'Work',children:[
    {type:'url',name:'Project',url},{type:'url',name:'Duplicate',url},
    {type:'url',name:'Unsupported',url:'chrome://settings/'}
  ]}
}}));
writeFileSync(join(chrome,'AccountBookmarks'),JSON.stringify({roots:{
  bookmark_bar:{type:'folder',name:'Work',children:[
    {type:'url',name:'Account copy',url},
    {type:'url',name:'Design notes',url:'https://example.invalid/notes'},
    {type:'url',name:'Weekly calendar',url:'https://example.invalid/calendar'},
    {type:'url',name:'Roadmap',url:'https://example.invalid/roadmap'},
    {type:'url',name:'Reading list',url:'https://example.invalid/reading-list'}
  ]}
}}));
const arc=join(sources,'Arc/User Data/Default');
mkdirSync(arc,{recursive:true});
writeFileSync(join(arc,'Bookmarks'),JSON.stringify({roots:{
  other:{type:'folder',children:[{type:'url',name:'Reading',url:'https://example.invalid/reading'}]}
}}));
writeFileSync(join(sources,'Arc/StorableSidebar.json'),JSON.stringify({sidebar:{containers:[{global:{}},{
  spaces:['lab',{id:'lab',title:'Lab',newContainerIDs:[{pinned:{}},'pins']}],
  items:['pins',{id:'pins',data:{itemContainer:{}},childrenIds:['note']},
         'note',{id:'note',data:{tab:{savedTitle:'Notes',savedURL:'https://example.invalid/notes'}}}]
}]}}));

const snapshot=join(sources,'Arc/StorableSidebar.2026-12-01-10-30-55-018.json');
const snapshotText=readFileSync(join(sources,'Arc/StorableSidebar.json'),'utf8').replace('Notes','Earlier notes');
writeFileSync(snapshot,snapshotText);

function launch(phase,...args) {
  const output=execFileSync(process.argv[2],args,{
    env:{...process.env,BROWSY_WELCOME_PHASE:phase},stdio:['ignore','pipe','inherit'],
    encoding:'utf8',timeout:30000,killSignal:'SIGKILL'
  });
  assert.match(output,/^PASS$/m,phase);
  assert.ok(existsSync(join(profile,'Default/Preferences')));
  assert.equal(existsSync(sidebar),['restart','migrate','migrated-restart'].includes(phase));
  console.log('✓ Welcome panel',phase);
}
launch('skip');
launch('restart');
const {entries}=JSON.parse(readFileSync(sidebar,'utf8'));
const named=name=>entries.find(entry=>entry.name===name);
assert.equal(named('From Chrome').parent,0);
assert.equal(named('Work').parent,named('From Chrome').id);
assert.equal(named('Project').parent,named('Work').id);
assert.equal(named('Project').url,url);
assert.equal(named('Design notes').parent,named('Work').id);
assert.equal(named('Weekly calendar').parent,named('Work').id);
assert.equal(named('Roadmap').parent,named('Work').id);
assert.equal(named('Reading list').parent,named('Work').id);
assert.equal(entries.filter(entry=>entry.url===url).length,1);
for(const name of ['From Arc','Notes','Reading','Duplicate','Account copy','Unsupported']) assert.ok(!named(name),name);

renameSync(profile,join(home,'saved'));
const page=join(home,'incoming.html');
writeFileSync(page,'<!doctype html><title>Local document</title>');
launch('incoming',pathToFileURL(page).href);
renameSync(profile,join(home,'linked'));
renameSync(join(sources,'Google'),join(home,'hidden-google'));
launch('only-arc');
renameSync(profile,join(home,'from-arc'));
const current=join(sources,'Arc/StorableSidebar.json');
renameSync(current,join(home,'hidden-current'));
launch('backup-only');
assert.equal(readFileSync(snapshot,'utf8'),snapshotText);
renameSync(profile,join(home,'from-backup'));
renameSync(join(home,'hidden-current'),current);
renameSync(join(home,'hidden-google'),join(sources,'Google'));
// The same page belongs to both Arc and Chrome. Each import keeps its
// original folder, and only the chosen Chrome profile should be revealed.
const numbered=join(sources,'Google/Chrome/Profile 2');
mkdirSync(numbered);
for(const [file,name,path] of [['Bookmarks','Team notes','notes'],['AccountBookmarks','Runbook','runbook']]) {
  writeFileSync(join(numbered,file),JSON.stringify({roots:{bookmark_bar:{
    type:'folder',name:'Team',children:[{type:'url',name,url:'https://example.invalid/'+path}]
  }}}));
}
launch('migrate');
const migration=JSON.parse(readFileSync(sidebar,'utf8'));
const saved=migration.entries;
function child(parent,name,url=null) {
  const matches=saved.filter(entry=>entry.parent===parent && entry.name===name);
  assert.equal(matches.length,1,name);
  assert.equal(matches[0].url,url,name);
  return matches[0];
}
const fromArc=child(0,'From Arc'),fromChrome=child(0,'From Chrome · Profile 2');
const pins=child(child(fromArc.id,'Lab').id,'Pinned');
const books=child(child(fromArc.id,'Bookmarks').id,'Other bookmarks');
const team=child(fromChrome.id,'Team');
child(pins.id,'Notes','https://example.invalid/notes');
child(books.id,'Reading','https://example.invalid/reading');
child(team.id,'Team notes','https://example.invalid/notes');
child(team.id,'Runbook','https://example.invalid/runbook');
assert.equal(saved.filter(item=>item.url?.startsWith('https://example.invalid/')).length,4);
assert.ok(!saved.some(item=>item.name==='From Chrome' || item.name==='Earlier notes'));
assert.equal(fromArc.collapsed,true);
assert.equal(fromChrome.collapsed,false);
assert.equal(team.collapsed,true);
renameSync(profile,join(home,'migrated'));

writeFileSync(join(numbered,'EncryptedBookmarks2'),'synthetic');
writeFileSync(join(arc,'EncryptedAccountBookmarks2'),'synthetic');
launch('protected-arc');
assert.equal(readFileSync(join(arc,'EncryptedAccountBookmarks2'),'utf8'),'synthetic');
renameSync(profile,join(home,'from-protected'));
renameSync(join(sources,'Arc'),join(home,'hidden-arc'));
launch('only-chrome');
renameSync(profile,join(home,'from-chrome'));
renameSync(join(sources,'Google'),join(home,'hidden-google'));
launch('empty');

// Keep both sources out of reach while reopening the migrated Browsy profile.
renameSync(profile,join(home,'from-empty'));
renameSync(join(home,'migrated'),profile);
assert.ok(!existsSync(join(sources,'Arc')) && !existsSync(join(sources,'Google')));
launch('migrated-restart');
assert.deepEqual(JSON.parse(readFileSync(sidebar,'utf8')),migration);
NODE
codesign --verify --strict --deep "$app"

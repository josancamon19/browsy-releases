// Hosted Mac only. Exercise the real installer in a fake home with the two
// public bundles. The restore test uses a debug profile and test keys.
// The final no-URL launch uses the untouched runner user without debugging.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync,mkdirSync,mkdtempSync,realpathSync,rmSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {checkUpgrade} from './e2e/upgrade.mjs';

const env=process.env;
assert.ok(process.platform==='darwin' && process.arch==='arm64' &&
  env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' &&
  env.RUNNER_OS==='macOS' && env.RUNNER_ARCH==='ARM64' &&
  env.RUNNER_TEMP?.startsWith('/') && env.GITHUB_JOB==='upgrade',
  'Requires the disposable GitHub-hosted Apple silicon upgrade job');
const previous=env.PREVIOUS_TAG,target=env.TARGET_TAG;
for(const tag of [previous,target]) assert.match(tag,/^v\d+\.\d+\.\d+$/);
const temp=realpathSync(env.RUNNER_TEMP);
const root=mkdtempSync(join(temp,'install pair.'));
const home=join(root,'Temporary home');
const bundle='Browsy.app';
const installed=join(home,'Applications',bundle);
const executable=join(installed,'Contents','MacOS','Browsy');
const staged=join(root,'dist',bundle);
const installer=join(root,'dist','Install Browsy.command');
const run=(cmd,args=[])=>execFileSync(cmd,args,{
  encoding:'utf8',timeout:60000,stdio:'pipe',env:{...env,HOME:home},
}).trim();
function checkBundle(location,tag) {
  assert.equal(realpathSync(location),location);
  assert.equal(run('plutil',['-extract','BrowsyReleaseVersion','raw',join(location,'Contents','Info.plist')]),
    tag.slice(1));
  run('codesign',['--verify','--strict','--deep','--architecture','arm64',
    '-R=identifier "com.browsy.desktop"',location]);
}

try {
  mkdirSync(home);
  for(const sub of ['dist','scripts']) mkdirSync(join(root,sub));
  for(const path of ['browsy','scripts/replace.c','scripts/app-status.sh','scripts/publish.sh'])
    copyFileSync(path,join(root,path));
  copyFileSync('scripts/install.sh',installer);
  const stage=(name,tag)=>{
    const source=join(temp,'upgrade',name,bundle);
    checkBundle(source,tag);
    run('cp',['-cR',source,staged]);
    checkBundle(staged,tag);
  };
  const status=()=>run(join(root,'browsy'),['--status']);
  stage('previous',previous);
  run(installer);
  checkBundle(installed,previous);
  const inode=statSync(installed).ino;
  assert.match(status(),/executables match/);
  rmSync(staged,{recursive:true});
  stage('target',target);
  assert.match(status(),/staged build differs/);
  console.log('✓ Installed '+previous+' and staged '+target+' from the two verified public disk images');

  await checkUpgrade({previous:executable,executable,
    async beforeQuit(editor) {
      assert.match(status(),/installed app is in use/);
      const expected=/^v0\.1\.[0-3]$/.test(previous)?'default':'denied';
      assert.equal(await editor.evaluate('Notification.permission'),expected);
      assert.throws(()=>run(installer),error=>error.status===1 &&
        error.stderr.includes('Quit '+installed+' before replacing it.'));
      assert.equal(statSync(installed).ino,inode);
      checkBundle(installed,previous);
      assert.equal(await editor.evaluate('sessionStorage.draft'),'unsaved');
      console.log('✓ The updater refused a running browser and left the draft untouched');
    },
    afterQuit(version) {
      assert.equal('v'+version,previous);
      assert.doesNotMatch(status(),/installed app is in use/);
      run(installer);
      checkBundle(installed,target);
      assert.notEqual(statSync(installed).ino,inode);
      assert.match(status(),/executables match/);
      console.log('✓ Replaced the closed app in the same Applications folder');
    },
  });
  const final=statSync(installed).ino;
  run(installer);
  assert.equal(statSync(installed).ino,final,'Reinstalling identical bytes should be a no-op');
  checkBundle(installed,target);
  console.log('✓ Verified the new signature after restart and skipped an identical reinstall');

  const firstWindow=join(root,'first-window');
  // Use the runner account's real temporary home for the Launch Services
  // test. Only the source installer above sees HOME redirected.
  execFileSync('xcrun',['clang','-arch','arm64','-fobjc-arc','-Wall','-Wextra','-Werror',
    'tests/FirstWindow.m','-framework','AppKit','-framework','CoreGraphics','-o',firstWindow],
    {stdio:'inherit',timeout:90000});
  execFileSync(firstWindow,[installed],{stdio:'inherit',timeout:110000});
  checkBundle(installed,target);
} finally {
  rmSync(root,{recursive:true,force:true});
}

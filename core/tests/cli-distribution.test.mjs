import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const read=p=>fs.readFileSync(path.join(repo,p),'utf8');
test('CLI installer downloads immutable repository source and validates Node before building',()=>{
 const s=read('scripts/Install-JHarnessProfileFromGitHub.ps1');
 assert.match(s,/a882c02f46905237e8fd843a7ca66c0ea1322fe3/);
 assert.match(s,/v8\.0\.0-alpha\.2-pinned-cli-preview/);
 assert.match(s,/ae1a50511be58e987483fdbc12125407443926d2d394669ade2352776e920dd3/);
 assert.match(s,/Expand-Archive/);
 assert.match(s,/Get-FileHash/);
 assert.match(s,/build-integrated-product.mjs/);
 assert.match(s,/Install-JHarnessProduct.ps1/);
 assert.doesNotMatch(s,/Invoke-Expression|\biex\b|Set-ExecutionPolicy|New-LocalUser|Register-ScheduledTask/i);
});
test('CLI plan and explicit typed consent precede network and install',()=>{
 const s=read('scripts/Install-JHarnessProfileFromGitHub.ps1');
 assert.ok(s.indexOf("if($Action -eq 'Plan')")>=0);
 assert.ok(s.indexOf("if($Action -eq 'Install' -and -not $ApproveInstall)")<s.indexOf('Invoke-WebRequest -Uri $archiveUrl'));
 assert.match(s,/Type INSTALL/);
 assert.match(s,/CANCELLED_NO_DOWNLOAD/);
 assert.match(s,/DESTINATION_ALREADY_EXISTS_PRESERVED/);
});
test('CLI alpha refuses to misrepresent OS security',()=>{
 const s=read('scripts/Install-JHarnessProfileFromGitHub.ps1');
 assert.match(s,/supervisorEnforced=\$false/);
 assert.match(s,/credentialsChanged=\$false/);
 assert.match(s,/modelCalls=0/);
});

test('default CLI pins portable v8 release and leaves profile bootstrap opt in',()=>{
 const s=read('scripts/Install-JHarnessFromGitHub.ps1');
 assert.match(s,/\[string\]\$Mode='Portable'/);
 const buildVersion=read('J_HARNESS_VERSION').trim();
 // Local review builds leave the last published installer and artifact pin intact.
 const publishedPins={
  '8.5.0-review.4':'8.4.7','8.5.1-review.1':'8.5.0','8.5.1-review.2':'8.5.0',
  '8.6.3-word.1':'8.6.2',
 };
 const version=publishedPins[buildVersion]??buildVersion;
 if(['8.5.1-review.1','8.5.1-review.2'].includes(buildVersion))assert.match(s,/7882ff27de5059fb25871e98db6c16986a9b1696d17ae1fb8839c92ef0e721ab/);
 if (buildVersion==='8.5.0-review.4')assert.match(s,/e2f8abed6ab16190b23fb05c3159a2892460cb5f36e37796c2b70341f277c425/);
 if (buildVersion==='8.6.3-word.1')assert.match(s,/\$expectedZipSha='b93830bf976fac692a3636cb6d6faf8a9fd302a96d9033ae21ee57d7813b12a5'/);
 assert.ok(s.includes(`$productVersion='${version}'`));
 assert.ok(s.includes(`$coreVersion='${version}'`));
 assert.ok(s.includes(`$releaseTag='v${version}'`));
 assert.ok(s.includes(`$assetName='J_Harness_v${version}_Windows_x64.zip'`));
 assert.match(s,/\$expectedZipSha='[a-f0-9]{64}'/);
 assert.match(s,/V8_PACKAGE_SHA256_MISMATCH_NO_FALLBACK/);
 assert.match(s,/Install-JHarnessLocal\.ps1/);
 assert.match(s,/Install-JHarnessProfileFromGitHub\.ps1/);
 assert.match(s,/globalConnectionRequired=\$false/);
 assert.match(s,/systemNodeRequired=\$false/);
 assert.match(s,/systemGitRequired=\$false/);
 assert.doesNotMatch(s.replace(/^\s*#.*$/gm,''),/releases\/latest|Invoke-Expression|\biex\b|Set-ExecutionPolicy/i);
 const download=s.indexOf('Invoke-WebRequest -Uri $assetUrl');
 const plainPlan=s.indexOf("if($Action -eq 'Plan' -and -not $Upgrade -and -not(Test-Path -LiteralPath $project -PathType Container))");
 const confirmation=s.indexOf("if($Action -in @('Install','Recover') -and -not $ApproveInstall)");
 assert.ok(plainPlan>=0&&plainPlan<download);
 assert.ok(confirmation>=0&&confirmation<download);
 assert.match(s,/\$arguments=@\{Action=\$Action;ProjectPath=\$project\}/);
 assert.match(s,/if\(\$Action -ne 'Plan'\)\{\$arguments.ApproveInstall=\$true\}/);
 assert.match(s,/if\(\$Upgrade\)\{\$arguments.Upgrade=\$true\}/);
});

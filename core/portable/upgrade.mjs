#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {contained,noLinks,sha256,validateRuntime,workspaceExclusionMatcher} from './lib/portable-context.mjs';
import {companyWordCandidate,companyWordVersion,projectBridge} from './lib/project-bridge.mjs';
import {projectBridgeRange} from './runtime/core/lib/client-guidance.mjs';
import {assertUpgradeHistory} from './runtime/core/lib/events.mjs';
import {applyLayout,hasPackageInstallers,interruptedLayout,planStructure,prepareLayout,rollbackLayout,summarizeLayout,verifyAppliedLayout,workspaceChangeExclusions} from './lib/structure.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.resolve(source, '../..');
const runtimeName = '.agents/j-harness';
const bindingName = '.ai/harness-project.json';
const workflowName = '.jh-artifacts/j-harness-core/workflow.json';
const upgradeRootName = '.jh-artifacts/j-harness-core/upgrades';
const launcherHashes = {
  'JHarness.cmd': 'ff81d970a1affc962829ea1710e02f9efec1893170262ab3e0d29bd9383087b4',
  'JHarness.ps1': 'f3aa61fb3d5bef96955d1cfa07c6f4d9001437c5ff8f147835fff3d11c3a0907',
};
const alpha = {
  distribution: '8.0.0-alpha.3',
  installScriptSha: '3809b205165682fed2c2e876f2ebeb727a8b5afc06a5c8591c377a8c2cb14db0',
  core: '8.0.0-core-beta.1',
  manifest: '8b3f4dc932d92525322cf8b733a518bc16679bec8efe161ac9e3e7e0e4a71224',
  portableGuide: '8d256875a31f8d0a6811b72d8c3d4dad7d165e6fe1829667ec0118ada4792e47',
  launcherHashes: {
    ...launcherHashes,
    'JHarness-README.md': '62d2b978f1ab57a369c28f2192db85a52da6a0ca621bd987cfedee69e9911aae',
  },
  recoveryLabel: 'ALPHA3',
};
const v81 = {
  distribution: '8.1.0',
  installScriptSha: 'ae33ec1c44db9ef070894d2a614a0dd77740a4296810b68f001ada8ea9a3c3df',
  core: '8.1.0',
  manifest: 'dca504705cb5658ba5a1d113c2dc4f41957bec12d94287f488c0747be9e6970c',
  portableGuide: '5cbdd1d3f2461b14fd7016f05861d09365d45884f8a23cb9efbe767a83a11461',
  launcherHashes: {...launcherHashes,'JHarness-README.md':'04c21b6710468ab0339c53a266aefb5d8756ac4639d224ab9af28d65b5d37655'},
  recoveryLabel: 'V8_1_0',
};
const v82 = {
  distribution: '8.2.0',
  installScriptSha: '6aa376368f44f17d4ec303a638042c6fda1f6a659542ee698c065cb99ea0135e',
  core: '8.2.0',
  manifest: '322d3a842e35d4ee204a6f24896707a1dcba870950182c1e7b03ba5fe857ac8e',
  portableGuide: '7574085e91d554fe46404b0531f62a0d33566c559ae4f9ec081c29bc47c96196',
  launcherHashes: {
    ...launcherHashes,
    'JHarness.ps1': '2e1444a2975d407c7f47e37faa487415cbd085955003be4248385de1c7709f17',
    'JHarness-README.md': 'affd3fb538fb2fba450f1723a9c8f98fd666cfd67c36917f0c8f665fa02379c2',
  },
  recoveryLabel: 'V8_2_0',
};
const v821 = {
  distribution: '8.2.1',
  installScriptSha: 'a365e3bde0000dc9e33242adef1f99cfac2094d91ba921e082e03cb5fe4b8eab',
  core: '8.2.1',
  manifest: 'c5e07ad9c52a07dfee5a1dade65ec3e98ca77d1e6668efc451d06c924c2ac100',
  portableGuide: 'ed9c665128b2d784429c8eca95a7dc97ec1c11fca8a4d480f4e6f4f03c62b179',
  launcherHashes: {
    ...v82.launcherHashes,
    'JHarness-README.md': 'f438e96c6f5cf79c933bbfd073d3973fa8d552cfabc9db5b8dc6c42b96e601a4',
  },
  recoveryLabel: 'V8_2_1',
};
const v822 = {
  distribution: '8.2.2',
  installScriptSha: '857c2618bf67807970ed8d1b33c11719b1b3376ec3fea15afbdf168775af6e41',
  core: '8.2.2',
  manifest: 'e44289503ce11116bfb547f2024dddfc5dcfd346470c99b99efd4257e85e3800',
  portableGuide: '2c1a7e0e5220b765f58e4b30a5020bd2d4175204d421d95c876bab0e7ada08f9',
  launcherHashes: {
    ...v821.launcherHashes,
    'JHarness-README.md': '5c75c4a3951436d99a03a7bf7d07f73a5b0e8d9d9d511188237db264f938f326',
  },
  recoveryLabel: 'V8_2_2',
};
const v823 = {
  distribution: '8.2.3',
  installScriptSha: 'bc1a254eceaca452b1c28e1e1a4fa6e0940eb28f1103d30f5822c8dd781b16c7',
  core: '8.2.3',
  manifest: 'e840d1a6ca5fc1839c519de66fe67919bf42f5b653f7804ccfef860ca6e94524',
  portableGuide: '658a788b5c001acdbe1ae76b2e66747594159d2ce160bf7af45ee6be3bde010b',
  launcherHashes: {...v822.launcherHashes,'JHarness-README.md':'f87fdab967537014ab5a33bf39749ec76ae571c2a479c9612eea504daa0ff11a'},
  recoveryLabel: 'V8_2_3',
};
const v830 = {
  distribution: '8.3.0',
  installScriptSha: '090760e2f1ec34240c034afe4beca80a807aaefe794e1c46394fccb836f5312c',
  core: '8.3.0',
  manifest: '81aa279efa94c4c6d15163e3cfac0f074e29eb6dd699c2caab81ba88d95f9ad9',
  portableGuide: '8fc5647faa25687a85c5cce102e67653e939f6aa71cd9bb0612c7e6854c76234',
  launcherHashes: v823.launcherHashes,
  recoveryLabel: 'V8_3_0',
};
const v831 = {
  distribution: '8.3.1',
  installScriptSha: 'ecccf7a229db552be2a9227e2f58d2df3c3387db83fb226cc4f6d0412631081f',
  core: '8.3.1',
  manifest: 'f82d8f059817dafe920d500a3e1472f7bdf089e3ca3222692d13a23b54a0ac8c',
  portableGuide: '1dc42e31ff6c2b4259201a741723d02293a5fc7c5818ab531d77b67a64abf604',
  launcherHashes: v830.launcherHashes,
  recoveryLabel: 'V8_3_1',
};
const v832 = {
  distribution: '8.3.2',
  installScriptSha: '28aba17244eca833e94cbf77c084b2b9992840f09d37cbf76dab89f8405d9986',
  core: '8.3.2',
  manifest: '066e74931095233a44012d086281d8e5f809ef67dc10ccad74d1cc30e3bcdc9d',
  portableGuide: '68c2a0b0194806cf44bc1eedae2b8daf1d92c39dee5edb11f073f3e616239208',
  launcherHashes: v831.launcherHashes,
  recoveryLabel: 'V8_3_2',
};
const v833 = {
  distribution: '8.3.3',
  installScriptSha: '72c9a2507112681b6eb7515a9aa96e42ff81bba1a91e63454387aac5828798d0',
  core: '8.3.3',
  manifest: '20ab1d7b595c444dba1090cb0fe552387c24dcf63c4093f2f8e2361c41debce8',
  portableGuide: '49e8b3c944b89358e74b042a028484187175bda0c38af8fc8fde558aad7b731f',
  launcherHashes: v832.launcherHashes,
  recoveryLabel: 'V8_3_3',
};
const v834 = {
  distribution: '8.3.4',
  installScriptSha: '81cf53207e54b546f2ee128a27312b294874fc626a05c5721293730e794b8bce',
  core: '8.3.4',
  manifest: 'a0b516111a8aa2d92a53a61ab4c49ffe40699d6216e30311a4e1ec61029dd379',
  portableGuide: '2fcf7b5ecc97edf0881a09c060b8f2454dfbe78d2508d8ae32bf39a35eacbb92',
  launcherHashes: v833.launcherHashes,
  recoveryLabel: 'V8_3_4',
};
const v835 = {
  distribution: '8.3.5',
  installScriptSha: '8f6cc826273d3f8b5b8f86ebae0255f6603f04fb6f686a0c7ad28a2ef3348111',
  core: '8.3.5',
  manifest: '1215841b574dbfbab07d4165a4c29b2283f757cd7b91d4c7123c4ea1e9053f9a',
  portableGuide: '2579f5068c1e74e00b5049c72bd2e374f2058b83b04cd17b412fdb120e2c5d6c',
  launcherHashes: v834.launcherHashes,
  recoveryLabel: 'V8_3_5',
};
const v836 = {
  distribution: '8.3.6',
  installScriptSha: '73ca1e689fdd70f4aa7d24bda220fa133fab9a13d5b93df3f47082fe173a23e2',
  core: '8.3.6',
  manifest: '1fc71816e34d759c89ee371d08505516f8d1f9a727a237f37d2085df9f56a67f',
  portableGuide: '54088f1c6482b439aced4674c1c348701c4bfcd520c485178d1d8403fc60b2d5',
  launcherHashes: v835.launcherHashes,
  recoveryLabel: 'V8_3_6',
};
const v837 = {
  distribution: '8.3.7',
  installScriptSha: '609a9b426d621a2e1a277649c82c13867c5ee618d880b411c59e534d2e697b8f',
  core: '8.3.7',
  manifest: 'b9d7910b8f1916507c1d4ee38bc35f2eda317c486a9a944b808c01dc43297717',
  portableGuide: '347dec2179bf0e55f83881f95a780a43c3ff03a123b205a506227db4f45988bd',
  launcherHashes: v836.launcherHashes,
  recoveryLabel: 'V8_3_7',
};
const v838 = {
  distribution: '8.3.8',
  installScriptSha: '59ba10cc17f29fc8fdb944f5bcbae32436d9d3eda183d7ee70b00813ea6a80cc',
  core: '8.3.8',
  manifest: 'e53dc80ec1b5ab3d86266aa486ee7a279d0d7c180b5bc4bff0377a14038830c1',
  portableGuide: 'e2fc3cad8e0c9096dcdbb8fa4dab0a09aa362e482652b50b2bc95db04caf53f4',
  launcherHashes: v837.launcherHashes,
  recoveryLabel: 'V8_3_8',
};
const v839 = {
  distribution: '8.3.9',
  installScriptSha: '4344a8699217d22b540a2cff378a06643d41e76dc11bd26709632526231a1e9b',
  core: '8.3.9',
  manifest: '4bfa6dc69f4a05016c128fa75516c6717384a8ac6a4b3f99712b1b87be84940b',
  portableGuide: '71e979ca8acff62e7ead8abfd37ad0b8f130f6373f4ad2205619b3eb481eaef4',
  launcherHashes: v838.launcherHashes,
  recoveryLabel: 'V8_3_9',
};
const firstV8310Candidate = {
  distribution: '8.3.10',
  installScriptSha: 'e89a427578bb263b75b924f091fc59a3128d4aa2db93621a175fb9a35dce55ee',
  core: '8.3.10',
  manifest: '4cffd9dd1ac92e786ab75f92b8aa6c7988d5ce287e4ef7e1f90f67d7d1a17e5a',
  portableGuide: '791f09a8c4b53c6d9968feae3097c1b4509b3696018da7bc2cc9d7085d70a51f',
  launcherHashes: v839.launcherHashes,
  recoveryLabel: 'V8_3_10',
  resumeGuidance: false,
};
// The signed-off v8.3.10 release ZIP differs from the earlier candidate.
const v8310 = {
  ...firstV8310Candidate,
  installScriptSha: 'bd15785ab8ffb14766879b9e123e25103950068706d8c4e9e900ed89fa886307',
  manifest: '9b6eb72ddc276252c552989cf939214e35ab02e0ebe1f48ebe1a81285d472fbe',
  portableGuide: '1993d6dcda899eed9498bcc4365d5acae3488c156c4f04dbd4b1ea897147f17d',
  resumeGuidance: true,
};
// Published Windows x64 ZIP pinned by the v8.3.11 installer. A local rebuild
// with the same version string must never stand in for these bytes.
const v8311 = {
  distribution: '8.3.11',
  installScriptSha: '0a59121aba93776fc3ed01d6daa7c60dc1e7647bdc0c98a9fd78e40e0248c58c',
  core: '8.3.11',
  manifest: 'b93f96aa87f38dc2d7c64551214f618b344fecf33345e3ba832e2a470be3a217',
  portableGuide: '9bfaaeba350c9f8e53fdd34afec976446ced68172e5c82439de3fafc68b37ca6',
  launcherHashes: v8310.launcherHashes,
  recoveryLabel: 'V8_3_11',
};
// Published 8.4.0 Windows x64 ZIP, SHA-256 97aad1531ac840928c809a7f9a0d4ba4e7b4bd3b0df3cc2bc35420863e2a558b.
// Release identity comes from these reviewed bytes, never the project version alone.
const v840 = {
  distribution: '8.4.0',
  core: '8.4.0',
  installScriptSha: '9d5a8e4d3332c222416fc5201f1a4af3dde8db7560eaf275129c137dda4c4332',
  manifest: '64b9c5cfdbffe43581b4e6e2eb8d5a9266ae3bf653d20f84d0a9680fe5fd858f',
  portableGuide: 'b92a20e2aa7943397675a49b4622cacb61fa856d743dc7c84f65223b69d742b1',
  launcherHashes: v8311.launcherHashes,
  recoveryLabel: 'V8_4_0',
};
// Published 8.4.1 Windows x64 ZIP, SHA-256 2a37e19a5a147605f31b0067cf663d6e0c1c7bb7f93d190851b53368a13083eb.
const v841 = {
  distribution: '8.4.1',
  core: '8.4.1',
  installScriptSha: '25017de6473da3e68f801cb585bf9bc443d9b6c9dfe11afc518a01024fafd97e',
  manifest: 'fa5c7fa44e3544e2fb3ce145f8256b76e6fcf2e8ed18bfd1d522e604aa93f245',
  portableGuide: 'eb98f77c2acbb0a1a29a7e3fa656416ffbe1a98377719b6885803cbb72595360',
  launcherHashes: v840.launcherHashes,
  recoveryLabel: 'V8_4_1',
};
// Published 8.4.2 Windows x64 ZIP, SHA-256 42b50b1543c5a4ea3110d5642fb0417f400c80d93064a2a35934be7f2634f7e2.
const v842 = {
  distribution: '8.4.2',
  core: '8.4.2',
  installScriptSha: 'ecd1484aec93c624a340f5b5e223ce7c641aac58af12fe74935c584e4b899e77',
  manifest: 'ff305290451bbcf7ac90b6ab8b59cdfc73e67d2e0c0ffb3b2f71dbd3c17ebda9',
  portableGuide: '48573c80078b92de6809953ff2623084ab79c59a797e9146400fa6b1ea9434ff',
  launcherHashes: v841.launcherHashes,
  recoveryLabel: 'V8_4_2',
};
// Published 8.4.3 Windows x64 ZIP, SHA-256 27844187afa823cd5b49a984dab62d718421e4619c2e7b7e7660c093dc514b10.
const v843 = {
  distribution: '8.4.3',
  core: '8.4.3',
  installScriptSha: '9b0c2c081c23db381b3063823cf969a7f3846bb27e056c9f70df29b25ebf9d6f',
  manifest: '42cdf5aa2d8fa8ca9caedadcfc8a25fae56c94afab77ebb4e608ded18ec99e33',
  portableGuide: 'a41dc7a4a5e1c2e303298bdd8ac6bb1f074362dbf83cdf0760bbaa9a0ccd6c6b',
  launcherHashes: v842.launcherHashes,
  recoveryLabel: 'V8_4_3',
  compactWorkflow: true,
};
// Published 8.4.4 Windows x64 ZIP, SHA-256 bc94748c1aee9b065f25249ad411d6d094375e95e2e1422f66480307f7c0d02d.
const v844 = {
  distribution: '8.4.4',
  core: '8.4.4',
  installScriptSha: '9d10387aeb4f7899f8d13a24b25d7889402b1953bc5629f1373f8c832f623736',
  manifest: 'd320b7bf5fa7c00a202121257753c3cc48b6be715b4db81d475f2d39b4cf4606',
  portableGuide: '49a46dc16d52ea3ca4e48dc0ef9d291d56795590f0951449d3a3e9d29452cb3f',
  launcherHashes: v843.launcherHashes,
  recoveryLabel: 'V8_4_4',
  compactWorkflow: true,
};
// Published 8.4.5 Windows x64 ZIP, SHA-256 e938a7808b93fb833851bb18da61f2fa8a45a252aa83598da1d3889a74a3fd6f.
const v845 = {
  distribution: '8.4.5',
  core: '8.4.5',
  installScriptSha: 'ce8eaf4f51b5d0ab80e371e1c43fdafdc498c9f17af5176bd6256f7a3a16e2e5',
  manifest: 'f5d8b89eca2385ff6b5f1d734240c1d8bcadd96edd3e95ebbcd1a1bc67d728ac',
  portableGuide: '7dd396ca93b456dd3e58ec2ce4d596fd74bb2b905439a056188a3f6a7ff07e91',
  launcherHashes: v844.launcherHashes,
  recoveryLabel: 'V8_4_5',
  compactWorkflow: true,
};
// Published 8.4.6 Windows x64 ZIP, SHA-256 a5c4e99865a3c0fba9a746bd24333a8bc3720746f2e9b811828dd37aa2894cb5.
const v846 = {
  distribution: '8.4.6',
  core: '8.4.6',
  installScriptSha: '904ce75d36f080ef8850a1d4789ed6f8ab290a0156dc0a3176276aede5df6f1d',
  manifest: 'b648319bfcdf00e59c035756c105fd0e81f2a0591779cbf35d36126dfb9bf712',
  portableGuide: '6f739da6d3c1fb77fbc97c44b9c7af45dd98c5748815eb1427c3d8f502978a6a',
  launcherHashes: v845.launcherHashes,
  recoveryLabel: 'V8_4_6',
  compactWorkflow: true,
};
// Published v8.4.7 Windows x64 release. Review builds use the same pinned recovery baseline.
const v847 = {
  distribution: '8.4.7',
  core: '8.4.7',
  installScriptSha: '05444d510f5697d62794d9674f4d7e45d2fc087461f12846922c9c60ab142b08',
  manifest: '4a389ebb74596a6b5e22e0daa08842e0585d0e4033cc4c8a3eb723a7fbc9716c',
  portableGuide: '8793d2bd08038c00d9848fc3c108e48fc4d93ff177a0c26e9767900f53f9ec44',
  launcherHashes: v846.launcherHashes,
  recoveryLabel: 'V8_4_7',
  compactWorkflow: true,
};
// One reviewed workspace preview. A matching version string alone grants no upgrade path.
const workspacePreview = {
  distribution: '8.4.2-workspace.1',
  core: '8.4.2-workspace.1',
  installScriptSha: 'c535f00d51cea00750ed1521eb205f6b747aa2a44cbf4550702179938fa9fcaa',
  manifest: 'ef73b9d226231a8859fab49455308c94cbe646b95e9d48edb36132c3ada610dd',
  portableGuide: '909c20b3db1613c13c7b66160f2e6a628b0bfef057d023fad4dbaf8486ab124e',
  launcherHashes: v841.launcherHashes,
  recoveryLabel: 'V8_4_2_WORKSPACE_1',
};
// Reviewed project-only Todo preview. Its launchers match 8.3.11. There is
// no supported self-installing package or generic prerelease upgrade path.
const todoPreview = {
  distribution: '8.3.11-todo.1',
  core: '8.3.11-todo.1',
  manifest: '5e77793a695a0eedcd893b5fb356899fd8e337455c16d8ac5bc21d6a58721adb',
  portableGuide: '9db0be69f727d36479f80fd3c2a558e13acff6cba931641005c0ec38b3435e79',
  launcherHashes: v8311.launcherHashes,
  recoveryLabel: 'V8_3_11_TODO_1',
};
const review1 = {
  distribution: '8.5.0-review.1', core: '8.5.0-review.1',
  installScriptSha: '380d406799a3dfca6d4433ba4cb6b72fd43c3a7cacdba18ee45d6bcb0cae6946',
  manifest: '1a1d815313228d43dc7d7c6a65b39cb87941843864cad0cbacfd65f306b29ed8',
  portableGuide: '7afa42b98662195a860cb0fdee84eb64b77c59823929320e32a9010850027cff',
  launcherHashes: {...v847.launcherHashes,'JHarness-README.md':'f87fdab967537014ab5a33bf39749ec76ae571c2a479c9612eea504daa0ff11a'},
  recoveryLabel: 'V8_5_0_REVIEW_1',
  compactWorkflow: true,
};
const review2 = {
  distribution: '8.5.0-review.2', core: '8.5.0-review.2',
  installScriptSha: 'dbfce964af03fbe2bfd6d9c4277e2191227acd5ec129260d55ae4498d171e458',
  manifest: '66ab584a546f22e5953a386e74333c252293b3916934f0101fde84b4932c2a56',
  portableGuide: '99f19436db0dfce5f46546d4ca9fa681fda6c73b5b655c4d544f172d1e789738',
  launcherHashes: {...review1.launcherHashes,'JHarness.ps1':'b2c6e4c71424b0de98d7fe70f3f20152f2fe78038ebdc35f2bb8af9f4f7a92e4'},
  recoveryLabel: 'V8_5_0_REVIEW_2',
  compactWorkflow: true,
};
const review3 = {
  distribution: '8.5.0-review.3', core: '8.5.0-review.3',
  installScriptSha: '9ad423bb72e08cd3f9381bd45a61faf72d5fdfda886f414c7c84712674aa1bbc',
  manifest: '5b0cf3daafb7d0eb36ccfeb85893d1e7a4ffdf41a7bee8e6756a517b5fd23eab',
  portableGuide: '145de363db0111441681baad221a75c88daf4ca17fec7db216d847b888992af0',
  launcherHashes: {...review2.launcherHashes,'JHarness.ps1':'bfd086fcb8db2d8dfd66fe67b24e8a18c28f3619184139585e3a94be2df40899'},
  recoveryLabel: 'V8_5_0_REVIEW_3',
  compactWorkflow: true,
};
const review4 = {
  distribution: '8.5.0-review.4', core: '8.5.0-review.4',
  installScriptSha: '2e32fe695dcf46e6b19b3279fe80e2d34e0a654b619cdb32ff6b1b773c479d74',
  manifest: '830759f1dadb311e20515b64989f04c2f60e19906cc12748e70ac4c3833ce513',
  portableGuide: 'df38cd38f1fcb86e596d1ae33e24b0bc002f226c2ff858f990c93f6c9314d092',
  launcherHashes: review3.launcherHashes,
  recoveryLabel: 'V8_5_0_REVIEW_4',
  compactWorkflow: true,
};
const review5 = {
  distribution: '8.5.0-review.5', core: '8.5.0-review.5',
  installScriptSha: '49bbf05a5ed3eb2cb3252a7e19b39d5a3711d2c0776ee0c3fe0f7aca8716a238',
  manifest: 'd29b25bff5d1f56c5138645905183dc74e95a5998f261b59233873d976100238',
  portableGuide: '6dc05b4579ff0c5c11ca75d3ee67a6bc91aae1e13deb9232c63cbd326346000f',
  launcherHashes: review4.launcherHashes,
  recoveryLabel: 'V8_5_0_REVIEW_5',
  compactWorkflow: true,
};
const review6 = {
  distribution: '8.5.0-review.6', core: '8.5.0-review.6',
  installScriptSha: '1910f2073fb02604e1b240011b49717176afcc8c8bccfbc98e29bc4eff7188fb',
  manifest: 'd10e3125d3704b4d1d688a4f8bf2395b20c7f15f19a9f36dc0e250672a565940',
  portableGuide: '563fb5e80a28987c0045c6b56cbd68eb2c859720043efbf99bc3626c40b08e9c',
  launcherHashes: {...review5.launcherHashes,'JHarness.ps1':'29cc8451490eb991a818c0d1238204691ca09d53e16ef1badcbfe0d8c55295a6'},
  recoveryLabel: 'V8_5_0_REVIEW_6',
  compactWorkflow: true,
};
const review7 = {
  distribution:'8.5.0-review.7',core:'8.5.0-review.7',
  installScriptSha:'e89fd002cf10c4d6b158d4ded16f77c938e855c26fc35be3d5b05ac8f68355da',
  manifest:'beb1c01f5c44a7691eccc0be57b65735b0463f4ef704a7b5cdd7914dc02a1d71',
  portableGuide:'6c3557f9ee7eca34118839c05c1abdd403a8472f2521f12ebab1b283fe7348b6',
  launcherHashes:{...review6.launcherHashes,'JHarness.ps1':'8376fa715ca5e3fe45b505a11e9084c68a78af6e5333c3ab3390cd72e08c20e6'},
  recoveryLabel:'V8_5_0_REVIEW_7',compactWorkflow:true,
};
const review8 = {
  distribution:'8.5.0-review.8',core:'8.5.0-review.8',
  installScriptSha:'ba0746d0a89662a13350b472b647b5841709d77eecd18714912367a96208a75f',
  manifest:'21ca771b74a9da42ea383a658a53136feac35e04486f3f2db591a31eb195f17e',
  portableGuide:'4f35589d2ebcb39b22b3af42f95541f92bc05484360e796536e77b59fb2ee159',
  launcherHashes:{...review7.launcherHashes,'JHarness-README.md':'2b5c28dbfada400b826fc1f02716e8e21dc22dc7946fe699eca6fe4d4e274456',
    'Orca-Setup.exe':'88c793b3b7f3808b430d2ca68154c619f0f95ae73cdf14d1b0a14b3b779f12e9'},
  recoveryLabel:'V8_5_0_REVIEW_8',compactWorkflow:true,
};
const review9 = {
  distribution:'8.5.0-review.9',core:'8.5.0-review.9',
  installScriptSha:'6e2ebd4efe811b7a3077c88e6106e3f7b0ddf262af730b3cdb628110fcc10c68',
  manifest:'ae23bbcedb76e8a3ffc98f15f1f59556790722179f36088704a4cc309e3a024f',
  portableGuide:'4f35589d2ebcb39b22b3af42f95541f92bc05484360e796536e77b59fb2ee159',
  launcherHashes:{...review8.launcherHashes,'JHarness-README.md':'4a4f8403b7f44d5782d082e7bdad93c745f8ad5fb4df0ff46b549d98bbf4ce25',
    'Orca-Setup.exe':'d7588f1a790e9dd33e79247b7f8222bd5c75befb1348bed31732056576f66295'},
  recoveryLabel:'V8_5_0_REVIEW_9',compactWorkflow:true,
};
const v850 = {
  distribution:'8.5.0',core:'8.5.0',
  installScriptSha:'e9592716dc8b6c1d2345a83206e9f73092342e4320892fddfb5adb259e17fec3',
  manifest:'951e80047f025a9bd3fa8e7888d648d447333c077ceb97403a77729631186218',
  portableGuide:'4f35589d2ebcb39b22b3af42f95541f92bc05484360e796536e77b59fb2ee159',
  launcherHashes:{...review9.launcherHashes,
    'Orca-Setup.exe':'da6f1940672a5175aa64df8ec8f8130fd2bdd17c4ccb473d4468fe4a258a9794'},
  recoveryLabel:'V8_5_0',compactWorkflow:true,
};
const v851Review1 = {
  distribution:'8.5.1-review.1',core:'8.5.1-review.1',
  installScriptSha:'a26a40a6008a40937ea9dbd6bb878039129e09b57e91428ae8a374809ce2be58',
  manifest:'6674c19c4149188cc0be171dd9f3e4e9879d2201c64d71e4c0ac25281ebed6ec',
  portableGuide:'7dd0f656d28bacacaef8ffe1240cd6b5ccc4280467c3bf674b481c2722561212',
  launcherHashes:{...v850.launcherHashes,
    'Orca-Setup.exe':'8fb14865dcb2853c3ea60352f1ddea95ed952e12cf90f0deb89540e02659eb77'},
  recoveryLabel:'V8_5_1_REVIEW_1',compactWorkflow:true,
};
const v851Review2 = {
  distribution:'8.5.1-review.2',core:'8.5.1-review.2',
  installScriptSha:'869f7184a50776cdd3be2307b7cc641886d717f1cd2f198858780059f794ceb2',
  manifest:'eedabdf07cf96c6f1909242ace2d448e1e57d1500cf5af7e8c18bd5ddac41c3a',
  portableGuide:'bcb789bf43fa966ec2f612f200f7ef2fc1f84024b3ca8c26740e7a55ea2279f3',
  launcherHashes:{...v851Review1.launcherHashes,
    'Orca-Setup.exe':'9814c9fdbcb1ab1757c92992ff8ed1d45d66289386a87af71d13519c186b834f'},
  recoveryLabel:'V8_5_1_REVIEW_2',compactWorkflow:true,
};
const orcaSetupLauncher='Orca-Setup.exe';
const v851Published={
  distribution:'8.5.1',core:'8.5.1',
  manifest:'3a047a009e543d5649cc46e0db4d65457ec6ccefff333666c981d44d3d93b360',
  portableGuide:'dab129540791d87c4cec00d0016d5877bc1920cfda2dc21c8c2fbcc920ba1e85',
  installScriptSha:'ddd5676acab20a1701471911901c8f702dbb07c01a2edee0614e30f9fe850ed2',
  launcherHashes:{'JHarness.cmd':launcherHashes['JHarness.cmd'],
    'JHarness.ps1':'8376fa715ca5e3fe45b505a11e9084c68a78af6e5333c3ab3390cd72e08c20e6',
    'Orca-Setup.exe':'fd87933ba45195ce08816b5a5babfb72534380190b8508b66d76452008af3627'},
  recoveryLabel:'V8_5_1_PUBLISHED',compactWorkflow:true,
};
// Byte pins from the published Windows x64 v8.6.0 ZIP.
const v860Published = {
  distribution:'8.6.0',core:'8.6.0',
  manifest:'d3a9e8527d37de80edb590d79616eb769aa2098b7eca4a8ece3ac1ac4bcdc26f',
  portableGuide:'af5db68b2fca761d26e1313fcc32d05d7257363d29fe6562dfb5370f2dce0d92',
  installScriptSha:'5c28193187533229b236544f1ba1edc9f0a5388a6929d6b519b6d71adf9e9b01',
  launcherHashes:{
    'JHarness.cmd':'ff81d970a1affc962829ea1710e02f9efec1893170262ab3e0d29bd9383087b4',
    'JHarness.ps1':'8376fa715ca5e3fe45b505a11e9084c68a78af6e5333c3ab3390cd72e08c20e6',
    'JHarness-README.md':'4a4f8403b7f44d5782d082e7bdad93c745f8ad5fb4df0ff46b549d98bbf4ce25',
    'Orca-Setup.exe':'ee4f3debcd2bae9516a56f0d517d7cce799e6a54509934e345751707615da615',
  },
  recoveryLabel:'V8_6_0_PUBLISHED',compactWorkflow:true,
};
// Byte pins from the published Windows x64 v8.6.1 ZIP.
const v861Published = {
  distribution:'8.6.1',core:'8.6.1',
  manifest:'3428e9d24c2c185e35180d6a1f86e72e53acb9aa9edbac109c8ab65813e5bcd2',
  portableGuide:'8c6d8990d4b3eaf0a7ac593ccb151f62c8b55a6030561f23db27e508df24c1bc',
  installScriptSha:'f45d3ab508ae45994f25900a1de902531362dc6ec41fd2b069bd86082b8ebd7a',
  launcherHashes:{
    ...v860Published.launcherHashes,
    'JHarness-README.md':'47f63fd0674329ee25df567a1a95c7dbd8c2389003a17bae95dd2d32a4e44a12',
    'Orca-Setup.exe':'fcceef4c66b23b16ea9388368b651ae3a58347583d70eb13f9328ecf269c6c50',
  },
  recoveryLabel:'V8_6_1_PUBLISHED',compactWorkflow:true,
};
const v862='8.6.2';
// Byte pins from the published Windows x64 v8.6.2 ZIP.
const v862Published = {
  distribution:v862,core:v862,
  manifest:'a2c00fc33f0803b80a77716108cffa3c3da61221cc9e03746ddc9e7669e01890',
  portableGuide:'4c4d7e6363bc7ba0af110628f05186fbd488cf0a7d5c589df7be47e111fa3369',
  installScriptSha:'afa9ced78bdd86e0937b0a3038696ff94bb8c03261898767bc35f936fc9a41b5',
  launcherHashes:{
    ...v861Published.launcherHashes,
    'JHarness-README.md':'fd3ac9914bb60a5401152b98d45ce9e7d42f69b8f0d2882eadbcaf1b55ee5ca8',
    'Orca-Setup.exe':'84beaa1822e0a34c42f24ef25accab522c5691055edc05f4ad4c1529f570b4f4',
  },
  recoveryLabel:'V8_6_2_PUBLISHED',compactWorkflow:true,
};
// Byte pins from the published Windows x64 v8.6.3 ZIP.
const v863Published = {
  distribution:companyWordVersion,core:companyWordVersion,
  manifest:'f928bd019dbd69e8177e786ae626e65f0095488eaaf84fdad6730305f63d6c53',
  portableGuide:'b7e0a9c1cd98287a5ab5dc180d3f2581c33d8f10c4c7876594e715c336328db5',
  installScriptSha:'c909c821bd2d9cb1f95446833402993c6596036996df944aa3157f2e47b0b9dc',
  launcherHashes:{
    ...v862Published.launcherHashes,
    'JHarness-README.md':'f2c07777aeba6b87d3d4f32360bc42c9f740325c31e5eda160387d9763de7f1f',
    'Orca-Setup.exe':'440a7529f36acd436f5ac845dc246b19cde591a6f97daff6fcee23bc62832997',
  },
  recoveryLabel:'V8_6_3_PUBLISHED',compactWorkflow:true,
};
const v864='8.6.4';
const historyPin = build => [v840,v841,v842,v843,v844,v845,v846,v847,review1,review2,review3,review4,review5,review6,review7,review8,review9,v850,v851Review1,v851Review2,v851Published,v860Published,v861Published,v862Published,v863Published,workspacePreview,todoPreview].includes(build) ? build.manifest : null;
const nextPortableVersion='8.6.0';
function previousBuild(pin, target) {
  if(target.distributionVersion===v864)return pin===v863Published.manifest?v863Published:null;
  if(target.distributionVersion===companyWordVersion)return pin===v862Published.manifest?v862Published:null;
  if(target.distributionVersion===companyWordCandidate)return target.localCandidate&&pin===v862Published.manifest?v862Published:null;
  if(target.distributionVersion===v862)return pin===v861Published.manifest?v861Published:null;
  if(target.distributionVersion===v861Published.distribution)return pin===v860Published.manifest?v860Published:null;
  if(target.localCandidate||target.distributionVersion===nextPortableVersion)return pin===v851Published.manifest?v851Published:null;
  if (pin === v850.manifest) {
    if (!['8.5.1-review.1','8.5.1-review.2','8.5.1'].includes(target.distributionVersion)) throw Error('NEWER_PORTABLE_TARGET_REQUIRED');
    return v850;
  }
  if (pin === v851Review1.manifest) {
    if (!['8.5.1-review.2','8.5.1'].includes(target.distributionVersion)) throw Error('NEWER_PORTABLE_TARGET_REQUIRED');
    return v851Review1;
  }
  if (pin === v851Review2.manifest) {
    if (target.distributionVersion !== '8.5.1') throw Error('NEWER_PORTABLE_TARGET_REQUIRED');
    return v851Review2;
  }
  const preview=[review1,review2,review3,review4,review5,review6,review7,review8,review9].find(build=>build.manifest===pin);
  if (preview) {
    if (target.distributionVersion !== '8.5.0') throw Error('NEWER_PORTABLE_TARGET_REQUIRED');
    return preview;
  }
  if (pin === workspacePreview.manifest || pin === todoPreview.manifest) {
    if (target.distributionVersion !== '8.4.7') throw Error('NEWER_PORTABLE_TARGET_REQUIRED');
    return pin === workspacePreview.manifest ? workspacePreview : todoPreview;
  }
  // Only byte-pinned developer builds may enter the isolated rehearsals.
  // No stable target accepts this pin, or a project-supplied replacement.
  if (target.distributionVersion === '8.4.0-readiness.5' &&
      pin === '886301b0ee67e5c9a9774fe9942fe80cf25017a1ea741b227792c4bc36d02716') {
    return {distribution:'8.4.0-readiness.4',core:'8.4.0-readiness.4',manifest:pin,
      installScriptSha:'c4a185c8447b6ce579e8b6fd4e66da4bc815b86fd1e6ec52b050570e9db810e1',
      portableGuide:'ad0dbc7860b63c3fdcfd6492658747f4e15686a4e4a4fa740e3dd34dc9d11e55',
      launcherHashes:v8311.launcherHashes,recoveryLabel:'READINESS_PREVIEW'};
  }
  if (['8.4.0-readiness.4','8.4.0-readiness.5'].includes(target.distributionVersion) &&
      pin === '94a65ce77743b91d7b71295bd5b1a91c0084ef77998e39923895a38c6391a2cd') {
    return {distribution:'8.4.0-readiness.3',core:'8.4.0-readiness.3',manifest:pin,
      installScriptSha:'d2250b3073373758e973607f8b2f93b40b5235f4d93906cc75bd9c475b31b86d',
      portableGuide:'4d80cdf987c4119e5b0dea514af220de85870e79aba7616a21fbca0b5e45b322',
      launcherHashes:v8311.launcherHashes,recoveryLabel:'READINESS_PREVIEW'};
  }
  if (['8.4.0-readiness.3','8.4.0-readiness.4','8.4.0-readiness.5'].includes(target.distributionVersion) &&
      pin === '50ede3fcdc4e3ceb947b06899b0cd56b19e5b7521a86286f8bdc40501d258f45') {
    return {distribution:'8.4.0-readiness.2',core:'8.4.0-readiness.2',manifest:pin,
      installScriptSha:'b8c9e3e730ee0271dfd02a8a2f57ff540b5ce02344ad4e7e303e6e8e3447d68a',
      portableGuide:'336eb0ff8a523e279c36c13f8d31428125cf7d60e4afcd1acdcdef367792e776',
      launcherHashes:v8311.launcherHashes,recoveryLabel:'READINESS_PREVIEW'};
  }
  if (['8.4.0-readiness.2','8.4.0-readiness.3','8.4.0-readiness.4','8.4.0-readiness.5'].includes(target.distributionVersion) &&
      pin === '6801a25f109988017793c38e6ae339efcae1d5a31d173e44266ba17ef0adebd8') {
    return {distribution:'8.4.0-readiness.1',core:'8.4.0-readiness.1',manifest:pin,
      installScriptSha:'f5fe7965a6c6a3347c166d52b7677d3055cd14089c2385c0b8c4f9de09e78fec',
      portableGuide:'fb3f37d14793bd34fdef302df5265abef3ec6caabe7a336e9239e78ed217351f',
      launcherHashes:v8311.launcherHashes,recoveryLabel:'READINESS_PREVIEW'};
  }
  if (['8.4.0-readiness.1','8.4.0-readiness.2','8.4.0-readiness.3','8.4.0-readiness.4','8.4.0-readiness.5'].includes(target.distributionVersion) &&
      pin === '5e871fea5b6913e9c461d8bb2cb07cc768dccb2f4624b40f2a6e8077f2770286') {
    return {distribution:'8.4.0-readiness.0',core:'8.4.0-readiness.0',manifest:pin,
      installScriptSha:'ca433096f2c53ff860bb0f9d70978874ded36de3faa3d5ae0e568258ae4d6b8a',
      portableGuide:'c15414a7c4e0ee517dd07d685933faff8d3c5439b12612c4a7c10fa62a6ee25a',
      launcherHashes:v8311.launcherHashes,recoveryLabel:'READINESS_PREVIEW'};
  }
  for (const previous of [v847,v846,v845,v844,v843,v842,v841,v840,v8311]) {
    if (pin !== previous.manifest) continue;
    const [,minor,patch] = target.distributionVersion.split(/[.-]/).map(Number);
    const [,oldMinor,oldPatch] = previous.distribution.split('.').map(Number);
    if (minor < oldMinor || minor === oldMinor && patch <= oldPatch) throw Error('NEWER_PORTABLE_TARGET_REQUIRED');
    return previous;
  }
  return [
    alpha,v81,v82,v821,v822,v823,v830,v831,v832,v833,v834,v835,v836,v837,v838,v839,firstV8310Candidate,v8310,
  ].find(build => build.manifest === pin);
}
const manifestHash = runtime => sha256(fs.readFileSync(contained(runtime, 'manifest.json')));
const decode = bytes => new TextDecoder('utf-8', {fatal:true,ignoreBOM:true}).decode(bytes);
const read = file => JSON.parse(decode(fs.readFileSync(file)).replace(/^\uFEFF/, ''));

function assertRuntimeIdle(...runtimes) {
  if (process.platform !== 'win32') return;
  const paths = runtimes.map(runtime => contained(runtime,'vendor/win-x64/node.exe'));
  const script = [
    "$ErrorActionPreference='Stop'",
    '$paths=ConvertFrom-Json $env:JHARNESS_UPGRADE_RUNTIME_PATHS',
    'foreach($entry in @(Get-Process -Name node -ErrorAction SilentlyContinue)){',
    '  if($entry.Path -in $paths){exit 3}',
    '}',
    'exit 0',
  ].join('\n');
  const command = Buffer.from(script,'utf16le').toString('base64');
  const powershell = path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
  const env = {...process.env,JHARNESS_UPGRADE_RUNTIME_PATHS:JSON.stringify(paths)};
  const checked = spawnSync(powershell,['-NoProfile','-NonInteractive','-EncodedCommand',command],
    {env,windowsHide:true,encoding:'utf8',timeout:15000});
  if (checked.status === 3) throw Error('ACTIVE_WORKFLOW_COMMAND_BLOCKS_UPGRADE');
  if (checked.status !== 0) throw Error('RUNTIME_ACTIVITY_CHECK_FAILED');
}

function workRevision(project,priorManifest=null) {
  const workflowLock = contained(project, '.jh-artifacts/j-harness-core/workflow.lock');
  if (fs.existsSync(workflowLock)) throw Error('ACTIVE_WORKFLOW_COMMAND_BLOCKS_UPGRADE');
  for (const name of ['managed-development.lock','managed-edit-journal.json']) {
    if (fs.existsSync(contained(project,'.jh-artifacts/j-harness-core/'+name)))
      throw Error('MANAGED_DEVELOPMENT_RECOVERY_OR_COMPLETION_REQUIRED');
  }
  const workflowFile = contained(project, workflowName);
  const stateFile = contained(project, '.ai/harness-state.json');
  const eventsFile = contained(project, '.jh-artifacts/j-harness-core/events.jsonl');
  const workflowBytes = fs.existsSync(workflowFile) ? fs.readFileSync(workflowFile) : null;
  const stateBytes = fs.existsSync(stateFile) ? fs.readFileSync(stateFile) : null;
  const parse = bytes => bytes ? JSON.parse(decode(bytes).replace(/^\uFEFF/, '')) : null;
  const workflow = parse(workflowBytes);
  const state = parse(stateBytes);
  if (state?.operation_in_progress) throw Error('ACTIVE_DEVELOPMENT_OPERATION_BLOCKS_UPGRADE');
  if (workflowBytes && workflow?.finished !== true &&
      (workflow?.schema !== 1 || workflow.finished !== false ||
       typeof workflow.runId !== 'string' || !workflow.runId ||
       typeof workflow.goal !== 'string' || !workflow.goal.trim() || workflow.goal.length > 12000 ||
       !Array.isArray(workflow.plan) || !['analysis','plan','implement','verify','handoff'].includes(workflow.stage))) {
    throw Error('WORKFLOW_RECORD_REQUIRES_REVIEW');
  }
  if (priorManifest && workflow?.finished === false) {
    try { assertUpgradeHistory(path.dirname(eventsFile),workflow,priorManifest); }
    catch { throw Error('ACTIVE_WORKFLOW_HISTORY_REQUIRES_REVIEW'); }
  }
  return {
    activeTodo: Boolean(!workflow?.finished && workflow?.todo?.baseline),
    eventsSha: workflow?.finished === false && fs.existsSync(eventsFile) ? sha256(fs.readFileSync(eventsFile)) : null,
    workflowBytes,
    workflowSha:workflowBytes ? sha256(workflowBytes) : null,
    stateSha:stateBytes ? sha256(stateBytes) : null,
  };
}

function rebaseTodoBaseline(before, managedEdits, migration) {
  const workflow = JSON.parse(decode(before).replace(/^\uFEFF/, ''));
  if (workflow.finished) return before;
  const baseline = workflow.todo?.baseline;
  if (!baseline) return before;
  const key = name => process.platform === 'win32' ? name.toLowerCase() : name;
  const edits = new Map(managedEdits.map(edit => [key(edit.name), {before:edit.before===null?null:sha256(edit.before),after:sha256(edit.after)}]));
  let changed = false;
  // Pre-exclusion builds recorded independent files. Only migrate descendants
  // covered by the exact settings already present when this Todo started.
  // Never read the excluded files or refresh unrelated baseline entries.
  if (migration) {
    // Stored file names came from readdir, so the journal can replay this
    // conversion without inspecting the current layout or any live directory.
    // Check even when nothing is removed. A newly excluded tree could have
    // been created entirely after the original snapshot.
    const recorded = baseline.entries.find(([name]) => key(name) === '.ai/harness-layout.json')?.[1];
    if (!recorded || recorded !== migration.layoutSha256 || baseline.sha256 !== sha256(JSON.stringify(baseline.entries))) {
      throw Error('ACTIVE_TODO_WORKSPACE_EXCLUSIONS_REQUIRE_REVIEW');
    }
    const roots = new Set(migration.names);
    const retained = baseline.entries.filter(([name]) => !name.includes('/') || !roots.has(name.split('/')[0]));
    if (retained.length !== baseline.entries.length) {
      baseline.entries = retained;
      changed = true;
    }
  }
  baseline.entries = baseline.entries.map(([name,digest]) => {
    const edit = edits.get(key(name));
    // Keep any pre-existing difference so Todo still reports user edits.
    if (!edit || digest !== edit.before) return [name,digest];
    changed = true;
    return [name,edit.after];
  });
  for(const [name,edit] of edits){
    if(edit.before!==null||baseline.entries.some(([existing])=>key(existing)===name))continue;
    const original=managedEdits.find(row=>key(row.name)===name).name;
    baseline.entries.push([original,edit.after]);
    baseline.entries.sort((a,b)=>a[0].localeCompare(b[0],'en'));
    changed=true;
  }
  if (!changed) return before;
  baseline.sha256 = sha256(JSON.stringify(baseline.entries));
  return Buffer.from(JSON.stringify(workflow,null,2)+'\n');
}

function workDigest({workflowSha,stateSha,eventsSha}) {
  return {workflowSha,stateSha,eventsSha};
}

function sameWork(left,right) {
  return left.workflowSha === right.workflowSha && left.stateSha === right.stateSha && left.eventsSha === right.eventsSha;
}

// The installed schema has a top-level harness object. Replace only its three
// owned string tokens so other fields retain their exact formatting and values.
function patchBinding(bytes, targetVersion, targetHash, priorBuild) {
  const text = decode(bytes);
  const binding = JSON.parse(text.replace(/^\uFEFF/, ''));
  const managed = binding?.harness;
  if (binding?.schema_version !== 4 || binding.binding?.harness ||
      managed?.product !== 'J Harness Core' || managed.mode !== 'PROJECT_PORTABLE' ||
      managed.root !== runtimeName || managed.version !== priorBuild.core ||
      managed.manifest_sha256 !== priorBuild.manifest || managed.source_hash !== priorBuild.manifest) {
    throw Error('UNSUPPORTED_'+priorBuild.recoveryLabel+'_BINDING');
  }
  if (managed.manifestSha256 !== undefined) throw Error('AMBIGUOUS_MANIFEST_PIN_REQUIRES_REVIEW');
  const tokens = [...text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}\[\]:,]|[^\s{}\[\]:,"]+/g)];
  function property(objectIndex, name) {
    if (tokens[objectIndex]?.[0] !== '{') throw Error('MANAGED_JSON_OBJECT_REQUIRED');
    let depth = 0;
    const values = [];
    for (let index = objectIndex + 1; index < tokens.length; index++) {
      const token = tokens[index][0];
      if (token === '}' && depth === 0) break;
      if (depth === 0 && token.startsWith('"') && tokens[index+1]?.[0] === ':' && JSON.parse(token) === name) {
        values.push(index+2);
      }
      if (token === '{' || token === '[') depth++;
      if (token === '}' || token === ']') depth--;
    }
    if (values.length !== 1) throw Error('MANAGED_JSON_PROPERTY_MISSING_OR_DUPLICATE: '+name);
    return values[0];
  }
  const object = property(0, 'harness');
  const updates = Object.entries({version:targetVersion,manifest_sha256:targetHash,source_hash:targetHash})
    .map(([name,value]) => ({token:tokens[property(object,name)],value}))
    .sort((a,b) => b.token.index-a.token.index);
  return Buffer.from(updates.reduce((content,{token,value}) =>
    content.slice(0,token.index)+JSON.stringify(value)+content.slice(token.index+token[0].length),text));
}

function patchGuidance(bytes, version, priorBuild) {
  const text = decode(bytes);
  const block = projectBridgeRange(text,projectBridge(runtimeName,priorBuild.core,true,{
    resumeGuidance:priorBuild.resumeGuidance ?? true,
    compactWorkflow:priorBuild.compactWorkflow ?? false,
  }));
  if (!block) throw Error('MANAGED_PROJECT_BRIDGE_REQUIRES_REVIEW');
  const updated = projectBridge(runtimeName,version,true,{compactWorkflow:true}).replaceAll('\n',block.eol);
  return Buffer.from(text.slice(0,block.first)+updated+text.slice(block.after));
}

function replacement(name,bytes,target,targetPin,priorBuild) {
  if (name === bindingName) return patchBinding(bytes,target.version,targetPin,priorBuild);
  if (name === 'AGENTS.md') return patchGuidance(bytes,target.version,priorBuild);
  const expected = name === 'Install-JHarnessLocal.ps1' ? priorBuild.installScriptSha : priorBuild.launcherHashes[name];
  if (!expected || sha256(bytes) !== expected) throw Error('CUSTOM_LAUNCHER_REQUIRES_REVIEW: '+name);
  return fs.readFileSync(contained(packageRoot,name));
}

function upgradeExclusions(project,work) {
  const names = workspaceChangeExclusions(project);
  if (!names.length) return null;
  const outside = workspaceExclusionMatcher(project,names);
  if (!work.workflowBytes) return null;
  const workflow = JSON.parse(decode(work.workflowBytes).replace(/^\uFEFF/, ''));
  // Deferred plans are preserved across runs and revalidated if adopted.
  if (!workflow.finished && workflow.todo?.items?.some(item => item.status !== 'DEFERRED' && item.scope?.some(outside))) {
    throw Error('TODO_SCOPE_CONFLICTS_WITH_WORKSPACE_EXCLUSION');
  }
  if (!work.activeTodo) return null;
  // A case-only rename on ordinary Windows volumes still denotes the same
  // directory. Resolve the old spelling on the actual volume, then persist
  // exact names for recovery. Never fold two existing, distinct entries.
  const resolved = new Set(names);
  if (process.platform === 'win32') {
    const folded = new Set(names.map(name=>name.toLowerCase()));
    const roots = new Set(workflow.todo.baseline.entries.map(([file])=>file.split('/')[0]));
    for (const old of roots) {
      if (!resolved.has(old) && folded.has(old.toLowerCase()) && outside(old)) resolved.add(old);
    }
  }
  return {names:[...resolved],layoutSha256:sha256(fs.readFileSync(contained(project,'.ai/harness-layout.json')))};
}

function inspectOriginal(project,target,targetPin,priorPin) {
  const runtime = contained(project,runtimeName);
  const priorBuild = previousBuild(priorPin,target);
  if (!priorBuild) throw Error('PINNED_PORTABLE_UPGRADE_SOURCE_REQUIRED');
  const prior = validateRuntime(runtime,project);
  if (prior.version !== priorBuild.core || prior.distributionVersion !== priorBuild.distribution || prior.projectBinding !== 'BOUND_VERIFIED') {
    throw Error('BOUND_'+priorBuild.recoveryLabel+'_REQUIRED');
  }
  if (sha256(fs.readFileSync(contained(runtime,'PORTABLE.md'))) !== priorBuild.portableGuide ||
      fs.existsSync(contained(runtime,'tests'))) throw Error('CUSTOM_'+priorBuild.recoveryLabel+'_RUNTIME_REQUIRES_REVIEW');
  const work = workRevision(project,historyPin(priorBuild));
  const managedFiles = [bindingName,'AGENTS.md',...Object.keys(priorBuild.launcherHashes)];
  if (hasPackageInstallers(project)) managedFiles.push('Install-JHarnessLocal.ps1');
  const edits = managedFiles.map(name => {
    const before = fs.readFileSync(contained(project,name));
    return {name,before,after:replacement(name,before,target,targetPin,priorBuild)};
  }).filter(({name,before,after}) => !before.equals(after)||target.localCandidate&&name==='AGENTS.md');
  if (['8.5.0','8.5.1'].includes(target.distributionVersion) && !Object.hasOwn(priorBuild.launcherHashes,orcaSetupLauncher)) {
    const before=controlBytes(contained(project,orcaSetupLauncher));
    const after=fs.readFileSync(contained(packageRoot,orcaSetupLauncher));
    if (before===null) edits.push({name:orcaSetupLauncher,before,after});
    else if(!before.equals(after))throw Error('CUSTOM_LAUNCHER_REQUIRES_REVIEW: '+orcaSetupLauncher);
  }
  return {priorBuild,prior,work,edits};
}

function inspectUpgrade(project, target, targetPin) {
  const runtime = contained(project,runtimeName);
  const priorPin = manifestHash(runtime);
  const layout = planStructure(project);
  const result = {project,productVersion:target.distributionVersion,coreVersion:target.version,manifestSha256:targetPin,structure:summarizeLayout(layout)};
  if (priorPin === targetPin) {
    if (validateRuntime(runtime,project).projectBinding !== 'BOUND_VERIFIED') throw Error('BOUND_TARGET_REQUIRED');
    return {result:{...result,result:'ALREADY_CURRENT',effective:'READY_LOCAL'},edits:[],layout};
  }
  const {priorBuild,prior,work,edits} = inspectOriginal(project,target,targetPin,priorPin);
  if((target.localCandidate||[nextPortableVersion,v861Published.distribution,v862,companyWordVersion,v864].includes(target.distributionVersion))&&work.activeTodo)
    throw Error('ACTIVE_TODO_REQUIRES_STABLE_CHECKPOINT');
  const migration = upgradeExclusions(project,work);
  if (work.activeTodo && (layout.moves.length || layout.edits.length)) {
    throw Error('ACTIVE_TODO_LAYOUT_CHANGE_REQUIRES_REVIEW');
  }
  const afterWork = {...work};
  if (work.workflowBytes) {
    const after = rebaseTodoBaseline(work.workflowBytes,edits,migration);
    if (!after.equals(work.workflowBytes)) {
      edits.push({name:workflowName,before:work.workflowBytes,after});
      afterWork.workflowSha = sha256(after);
    }
  }
  return {result:{...result,result:'PLAN_ONLY_NOT_UPGRADED',previousProductVersion:prior.distributionVersion,
    previousCoreVersion:prior.version,previousManifestSha256:priorPin,managedChanges:[runtimeName,...edits.map(x=>x.name)],
    previousVerification:'REVERIFY_AFTER_UPGRADE'},edits,priorBuild,layout,work,afterWork,migration};
}

function writeNew(file,content) {
  const fd = fs.openSync(file,'wx',0o600);
  try { fs.writeFileSync(fd,content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

// A journal or receipt is a commit marker. Expose it only after its bytes
// have reached disk. A torn temporary file is never evidence of success.
function publishRecord(file,record) {
  const staged = file+'.pending-'+randomUUID();
  writeNew(staged,JSON.stringify(record,null,2)+'\n');
  move(staged,file);
}

function controlBytes(file) {
  return fs.existsSync(file) ? fs.readFileSync(file) : null;
}

function sameBytes(left,right) {
  return left===null || right===null ? left===right : left.equals(right);
}

function expectBytes(file,expected) {
  if (!sameBytes(controlBytes(file),expected)) throw Error('PROJECT_FILE_CHANGED_PRESERVED: '+path.basename(file));
}

function restoreUpgradeControl(file,staged,before,after) {
  expectBytes(file,after);
  if (before===null) fs.unlinkSync(file);
  else {
    writeNew(staged,before);
    fs.renameSync(staged,file);
  }
}

const moveWait = new Int32Array(new SharedArrayBuffer(4));
const moveRetryMs = [25,50,100,200,400,750,1000];

function move(from,to) {
  for(let attempt=0;;attempt++){
    noLinks(from);noLinks(to);
    if (fs.existsSync(to)) throw Error('UPGRADE_DESTINATION_ALREADY_EXISTS: '+path.basename(to));
    try {
      fs.renameSync(from,to);
      return;
    } catch(error) {
      // Windows may retain a transient image or scanner handle after doctor exits.
      // A persistent lock still leaves the transaction recoverable.
      if(process.platform!=='win32'||!['EPERM','EBUSY','EACCES'].includes(error.code)||
         attempt>=moveRetryMs.length)throw error;
      Atomics.wait(moveWait,0,0,moveRetryMs[attempt]);
    }
  }
}

function stageRuntime(destination,manifest) {
  // Windows Node 22 can crash in cpSync on a path containing Korean text.
  // Copy the validated inventory explicitly and verify it again before activation.
  fs.mkdirSync(destination);
  for (const rel of ['manifest.json',...manifest.files.map(file=>file.path)]) {
    const output = contained(destination,rel);
    fs.mkdirSync(path.dirname(output),{recursive:true});
    fs.copyFileSync(contained(source,rel),output,fs.constants.COPYFILE_EXCL);
  }
}

function doctor(runtime,project,expectedVersion,expectedProduct) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^NODE_(?:OPTIONS|PATH)$/i.test(name)));
  const processResult = spawnSync(contained(runtime,'vendor/win-x64/node.exe'),
    [contained(runtime,'portable.mjs'),'--project',project,'doctor'],{cwd:project,env,encoding:'utf8',windowsHide:true,timeout:30000});
  if (processResult.status !== 0) throw Error('UPGRADE_DOCTOR_FAILED: '+(processResult.stderr || processResult.error?.code || '').trim());
  const observed = JSON.parse(processResult.stdout);
  if (observed.effective !== 'READY_LOCAL' || observed.version !== expectedVersion || observed.runtimeIntegrity !== 'VERIFIED' ||
      (expectedProduct && (observed.distributionVersion !== expectedProduct || observed.projectBinding !== 'BOUND_VERIFIED'))) {
    throw Error('UPGRADE_DOCTOR_RESULT_MISMATCH');
  }
  return observed;
}

function assertStopped(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1 || pid > 2147483647) throw Error('INVALID_UPGRADE_PROCESS_ID');
  try { process.kill(pid,0); }
  catch (error) {
    if (error.code === 'ESRCH') return;
    throw Error('UPGRADE_PROCESS_STATUS_UNKNOWN: '+error.code);
  }
  throw Error('UPGRADE_PROCESS_STILL_RUNNING');
}

// The outer upgrade.lock protects the project until recovery completes.
// Scope the recovery claim to this transaction: after the outer lock has
// been removed, an interrupted cleanup cannot block any future upgrade.
function claimRecovery(directory,run,targetPin) {
  const claim = contained(directory,'recover.lock');
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
  if (fs.existsSync(claim)) {
    const owner = read(contained(claim,'owner.json'));
    if (owner.run !== run || owner.targetPin !== targetPin || !uuid.test(owner.token) ||
        fs.readdirSync(claim).length !== 1) throw Error('RECOVERY_OWNER_REQUIRES_REVIEW');
    assertStopped(owner.pid);
    // A second contender that read the same abandoned claim cannot replace
    // this nonempty archive or move the next owner's claim on top of it.
    move(claim,contained(directory,'recovery-owner-'+owner.token));
  }
  const token = randomUUID();
  const staged = contained(directory,'claim-'+token);
  fs.mkdirSync(staged);
  const bytes = Buffer.from(JSON.stringify({run,targetPin,token,pid:process.pid})+'\n');
  writeNew(contained(staged,'owner.json'),bytes);
  move(staged,claim);
  return () => {
    expectBytes(contained(claim,'owner.json'),bytes);
    move(claim,contained(directory,'recovery-owner-'+token));
  };
}

function recoverUpgrade(project,target,targetPin,lockFile) {
  const lockBytes = fs.readFileSync(lockFile);
  const {run,pid} = JSON.parse(lockBytes.toString('utf8'));
  if (typeof run !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(run)) {
    throw Error('INVALID_UPGRADE_TRANSACTION_ID');
  }
  assertStopped(pid);
  const directory = contained(project,upgradeRootName+'/'+run);
  fs.mkdirSync(directory,{recursive:true});
  const releaseRecovery = claimRecovery(directory,run,targetPin);
  try {
    expectBytes(lockFile,lockBytes);
    const journal = contained(directory,'journal.json');
    const completed = contained(directory,'receipt.json');
    const runtime = contained(project,runtimeName);
    const newPin = fs.existsSync(runtime) ? manifestHash(runtime) : null;
    let outcome;
    if (fs.existsSync(completed)) {
      const receipt = read(completed);
      if (receipt.result !== 'V8_PROJECT_UPGRADE_COMPLETE' || receipt.project !== project ||
          receipt.manifestSha256 !== targetPin || newPin !== targetPin) throw Error('COMPLETED_UPGRADE_REQUIRES_REVIEW');
      doctor(runtime,project,target.version,target.distributionVersion);
      verifyAppliedLayout(project,directory);
      outcome = 'COMPLETED_UPGRADE_VERIFIED';
    } else if (!fs.existsSync(journal)) {
      if (!previousBuild(newPin,target)) {
        throw Error('UNJOURNALED_UPGRADE_REQUIRES_REVIEW');
      }
      // No activation is allowed before journal publication. Revalidate the
      // original binding, work, runtime and controls independently of whether
      // a fresh migration would still be permitted under the user's layout.
      const {priorBuild} = inspectOriginal(project,target,targetPin,newPin);
      assertRuntimeIdle(runtime);
      doctor(runtime,project,priorBuild.core);
      outcome = priorBuild.recoveryLabel+'_PREPARATION_INTERRUPTED_ORIGINAL_VERIFIED';
    } else {
      const plan = read(journal);
      const priorBuild = previousBuild(plan.previousManifestSha256,target);
      if (plan.result !== 'PREPARED' || plan.project !== project || plan.manifestSha256 !== targetPin ||
          !priorBuild || !Array.isArray(plan.files)) {
        throw Error('UPGRADE_JOURNAL_DOES_NOT_MATCH_PACKAGE');
      }
      const currentWork = workRevision(project);
      if (historyPin(priorBuild) && !(plan.workBefore && plan.workAfter &&
          (sameWork(currentWork,plan.workBefore) || sameWork(currentWork,plan.workAfter))))
        throw Error('PROJECT_WORK_CHANGED_PRESERVED');
      const allowed = new Set([bindingName,'AGENTS.md','Install-JHarnessLocal.ps1',workflowName,...Object.keys(priorBuild.launcherHashes)]);
      if(['8.5.0','8.5.1'].includes(target.distributionVersion) && !Object.hasOwn(priorBuild.launcherHashes,orcaSetupLauncher)) allowed.add(orcaSetupLauncher);
      const edits = [];
      for (const [index,row] of plan.files.entries()) {
        if (!allowed.delete(row.name) || row.backup !== index+'.before') throw Error('INVALID_UPGRADE_RECOVERY_ENTRY');
        const file = contained(project,row.name);
        const added=row.name===orcaSetupLauncher&&row.beforeSha256===null;
        const before=added?null:fs.readFileSync(contained(directory,row.backup));
        const after=added?fs.readFileSync(contained(packageRoot,row.name)):
          row.name===workflowName?rebaseTodoBaseline(before,edits,plan.migration):replacement(row.name,before,target,targetPin,priorBuild);
        if ((added?null:sha256(before))!==row.beforeSha256 || sha256(after)!==row.afterSha256) throw Error('UPGRADE_BACKUP_DIGEST_MISMATCH');
        const current=controlBytes(file);
        if (!sameBytes(current,before) && !sameBytes(current,after)) throw Error('PROJECT_FILE_CHANGED_PRESERVED: '+row.name);
        edits.push({name:row.name,file,before,after,changed:!sameBytes(current,before)});
      }
      if (allowed.has(bindingName) || allowed.has('AGENTS.md')) throw Error('INCOMPLETE_UPGRADE_CONTROL_BACKUP');
      const previous = contained(directory,'previous-runtime');
      assertRuntimeIdle(runtime,previous);
      if (newPin !== null && newPin !== priorBuild.manifest && newPin !== targetPin) throw Error('PROJECT_RUNTIME_CHANGED_PRESERVED');
      const original = newPin === priorBuild.manifest ? runtime : previous;
      if (manifestHash(original) !== priorBuild.manifest ||
          sha256(fs.readFileSync(contained(original,'PORTABLE.md'))) !== priorBuild.portableGuide ||
          fs.existsSync(contained(original,'tests'))) throw Error('PREVIOUS_RUNTIME_CHANGED_PRESERVED');
      validateRuntime(original,directory);
      rollbackLayout(project,directory);
      if (newPin === targetPin) {
        validateRuntime(runtime,directory);
        move(runtime,contained(directory,'rejected-runtime'));
      }
      if (newPin !== priorBuild.manifest) move(previous,runtime);
      for (const edit of edits.reverse().filter(row => row.changed)) {
        restoreUpgradeControl(edit.file,contained(directory,'restore-'+randomUUID()),edit.before,edit.after);
      }
      doctor(runtime,project,priorBuild.core);
      outcome = priorBuild.recoveryLabel+'_RESTORED_VERIFIED';
    }
    const transaction = upgradeRootName+'/'+run;
    const report = {result:outcome,project,transaction,recoveredUtc:new Date().toISOString(),
      policyEvidence:{id:'P16',operation:'installer -Action Recover',transaction,result:outcome}};
    publishRecord(contained(directory,'recovery-'+randomUUID()+'.json'),report);
    expectBytes(lockFile,lockBytes);
    fs.unlinkSync(lockFile);
    return report;
  } finally {
    releaseRecovery();
  }
}

function applyUpgrade(project,target,targetPin,lockFile) {
  const run = randomUUID();
  const transaction = contained(project,upgradeRootName+'/'+run);
  fs.mkdirSync(path.dirname(lockFile),{recursive:true});
  const lock = fs.openSync(lockFile,'wx',0o600);
  let preserveLock = false;
  try {
    fs.writeFileSync(lock,JSON.stringify({run,pid:process.pid})+'\n');
    fs.fsyncSync(lock);
    const {result,edits,priorBuild,layout,work,afterWork,migration} = inspectUpgrade(project,target,targetPin);
    if (result.result === 'ALREADY_CURRENT') return result;
    const runtime = contained(project,runtimeName);
    assertRuntimeIdle(runtime);
    fs.mkdirSync(transaction);
    const previous = contained(transaction,'previous-runtime');
    const staged = contained(transaction,'candidate-runtime');
    const rejected = contained(transaction,'rejected-runtime');
    const control = edits.map((edit,index) => ({
      ...edit,file:contained(project,edit.name),backup:contained(transaction,index+'.before'),
      candidate:contained(transaction,index+'.after'),restore:contained(transaction,index+'.restore'),
    }));
    const receipt = {...result,transaction:upgradeRootName+'/'+run,
      ...(historyPin(priorBuild) ? {workBefore:workDigest(work),workAfter:workDigest(afterWork)} : {}),
      files:control.map(x=>({name:x.name,backup:path.basename(x.backup),beforeSha256:x.before===null?null:sha256(x.before),afterSha256:sha256(x.after)}))};
    const log = (name,status) => publishRecord(contained(transaction,name+'.json'),{...receipt,...status});
    let priorMoved = false, targetMoved = false;
    const changed = [];
    try {
      for (const file of control) {
        if(file.before!==null)writeNew(file.backup,file.before);
        writeNew(file.candidate,file.after);
      }
      stageRuntime(staged,target);
      validateRuntime(staged,transaction);
      if (manifestHash(staged) !== targetPin) throw Error('CANDIDATE_CHANGED_DURING_STAGING');
      prepareLayout(project,layout,transaction);
      log('journal',{result:'PREPARED',preparedUtc:new Date().toISOString(),...(migration?{migration}:{})});
      const checked = inspectUpgrade(project,target,targetPin);
      if (checked.result.result !== 'PLAN_ONLY_NOT_UPGRADED' ||
          !sameWork(checked.work,work) || !sameWork(checked.afterWork,afterWork) ||
          JSON.stringify(checked.layout) !== JSON.stringify(layout) ||
          JSON.stringify(checked.migration) !== JSON.stringify(migration)) throw Error('PROJECT_CHANGED_DURING_STAGING');
      for (const file of control) expectBytes(file.file,file.before);
      assertRuntimeIdle(runtime);
      move(runtime,previous); priorMoved = true;
      assertRuntimeIdle(runtime,previous);
      move(staged,runtime); targetMoved = true;
      for (const file of control) {
        noLinks(file.file);
        expectBytes(file.file,file.before);
        if(file.before===null)fs.copyFileSync(file.candidate,file.file,fs.constants.COPYFILE_EXCL);
        else fs.renameSync(file.candidate,file.file);
        changed.push(file);
      }
      applyLayout(project,transaction);
      const structure = summarizeLayout(planStructure(project));
      if (structure.status !== 'CONFORMING') throw Error('PROJECT_STRUCTURE_NOT_CONFORMING');
      const {clientChecks,todo} = doctor(runtime,project,target.version,target.distributionVersion);
      if (!sameWork(workRevision(project),afterWork)) throw Error('PROJECT_WORK_CHANGED_DURING_UPGRADE');
      const completion = {result:'V8_PROJECT_UPGRADE_COMPLETE',effective:'READY_LOCAL',structure,clientChecks,todo,completedUtc:new Date().toISOString(),
        policyEvidence:{id:'P16',operation:'installer -Upgrade',transaction:receipt.transaction,result:'V8_PROJECT_UPGRADE_COMPLETE'}};
      log('receipt',completion);
      return {...receipt,...completion};
    } catch (error) {
      let recovery = 'ORIGINAL_FILES_PRESERVED';
      try {
        for (const file of changed) {
          noLinks(file.file);
          expectBytes(file.file,file.after);
        }
        rollbackLayout(project,transaction);
        if (targetMoved) {
          validateRuntime(runtime,transaction);
          if (manifestHash(runtime) !== targetPin) throw Error('CANDIDATE_RUNTIME_CHANGED_PRESERVED');
          move(runtime,rejected);
        }
        if (priorMoved) {
          if (manifestHash(previous) !== priorBuild.manifest) throw Error('PREVIOUS_RUNTIME_CHANGED_PRESERVED');
          validateRuntime(previous,transaction);
          move(previous,runtime);
        }
        for (const file of changed.reverse()) {
          noLinks(file.file);
          restoreUpgradeControl(file.file,file.restore,file.before,file.after);
        }
        if (priorMoved) {
          doctor(runtime,project,priorBuild.core);
          recovery = priorBuild.recoveryLabel+'_RESTORED_VERIFIED';
        }
      } catch (restoreError) {
        preserveLock = true;
        recovery = 'MANUAL_RECOVERY_REQUIRED: '+restoreError.message;
      }
      log('failure',{result:'BLOCKED',error:error.message,recovery});
      throw Error(error.message+'; '+recovery+'; backup: '+receipt.transaction);
    }
  } finally {
    fs.closeSync(lock);
    if (!preserveLock) fs.unlinkSync(lockFile);
  }
}

try {
  const [action,projectPath,localFlag,localPin,...extra] = process.argv.slice(2);
  if (!['Plan','Install','Recover'].includes(action) || !projectPath || extra.length||
      localFlag!==undefined&&(localFlag!=='--local-candidate'||!/^[a-f0-9]{64}$/.test(localPin??'')))
    throw Error('Usage: upgrade.mjs Plan|Install|Recover <project> [--local-candidate <manifest sha256>]');
  noLinks(projectPath);
  const project = fs.realpathSync.native(path.resolve(projectPath));
  if (!fs.statSync(project).isDirectory() || project === path.parse(project).root) throw Error('PROJECT_DIRECTORY_REQUIRED');
  const target = validateRuntime(source,packageRoot);
  if (target.version !== target.distributionVersion ||
      !(/^8\.(?:3|4)\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(target.distributionVersion) ||
        ['8.5.0','8.5.1-review.1','8.5.1-review.2','8.5.1',nextPortableVersion,v861Published.distribution,v862,companyWordCandidate,companyWordVersion,v864].includes(target.distributionVersion))) {
    throw Error('EXPECTED_SUPPORTED_PORTABLE_PACKAGE');
  }
  const targetPin = manifestHash(source);
  if(target.distributionVersion===companyWordCandidate&&localFlag===undefined)throw Error('WORD_CANDIDATE_REQUIRES_LOCAL_MANIFEST_PIN');
  if(localFlag!==undefined){
    if(targetPin!==localPin||targetPin===v851Published.manifest||!['8.5.1',v862,companyWordCandidate].includes(target.distributionVersion)||
       !target.files.some(row=>row.path==='lib/orchestration-entry.mjs'))throw Error('LOCAL_CANDIDATE_PIN_OR_FEATURE_MISMATCH');
    target.localCandidate=true;
  }
  const lock = contained(project,upgradeRootName+'/upgrade.lock');
  const recoveryLock = contained(project,upgradeRootName+'/recover.lock');
  if (fs.existsSync(recoveryLock)) throw Error('UPGRADE_RECOVERY_IN_PROGRESS_OR_REQUIRES_REVIEW');
  let result;
  if (action === 'Recover') {
    if (!fs.existsSync(lock)) throw Error('NO_INTERRUPTED_UPGRADE');
    result = recoverUpgrade(project,target,targetPin,lock);
  } else {
    if (interruptedLayout(project)) throw Error('LAYOUT_RECOVERY_REQUIRED');
    if (fs.existsSync(lock)) throw Error('UPGRADE_IN_PROGRESS_OR_RECOVERY_REQUIRED: '+path.relative(project,lock));
    const preview = inspectUpgrade(project,target,targetPin).result;
    if (action === 'Install' && preview.structure.status === 'REVIEW_REQUIRED') {
      throw Error('LAYOUT_REVIEW_REQUIRED: '+preview.structure.issues.map(row=>row.path).join(', '));
    }
    if (action === 'Install' && preview.result === 'ALREADY_CURRENT' && preview.structure.status !== 'CONFORMING') {
      throw Error('LAYOUT_CHANGES_PENDING_USE_STRUCTURE_APPLY');
    }
    result = action === 'Plan' || preview.result === 'ALREADY_CURRENT' ? preview : applyUpgrade(project,target,targetPin,lock);
    if (action === 'Install' && result.result === 'ALREADY_CURRENT') {
      const {clientChecks,todo} = doctor(contained(project,runtimeName),project,target.version,target.distributionVersion);
      Object.assign(result,{clientChecks,todo});
    }
  }
  console.log(JSON.stringify(result,null,2));
} catch (error) {
  console.error(JSON.stringify({result:'BLOCKED',reason:error.message}));
  process.exitCode = 2;
}

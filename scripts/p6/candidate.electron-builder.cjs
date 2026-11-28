const path = require('node:path');
const { build } = require('../../package.json');

const productName = 'SelfDesignWorkDesktopP6Acceptance';

module.exports = {
  ...build,
  appId: 'com.selfdesign.workdesktop.p6acceptance',
  productName,
  extraMetadata: { version: '0.1.0-validation.5' },
  buildVersion: '0.1.0.5',
  electronDist: path.resolve(__dirname, '../..', build.electronDist),
  win: { ...build.win, target: ['nsis'], executableName: productName },
  nsis: {
    guid: '03270cc0-c581-408f-89aa-e9abc3160c38',
    oneClick: false,
    perMachine: false,
    allowElevation: false,
    allowToChangeInstallationDirectory: false,
    createDesktopShortcut: false,
    createStartMenuShortcut: false,
    runAfterFinish: false,
    deleteAppDataOnUninstall: false,
    artifactName: '${productName}-${version}-candidate-setup.${ext}',
  },
};

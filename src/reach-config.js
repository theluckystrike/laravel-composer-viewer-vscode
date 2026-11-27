'use strict';
module.exports = {
  prefix: 'zovoComposerview',
  triesKey: 'zovoComposerview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditComposerConfig', title: 'Audit Laravel & Composer security', command: 'zovoComposerview.auditComposerConfig' },
    { id: 'diffComposerConfigs', title: 'Compare two Composer configs', command: 'zovoComposerview.diffComposerConfigs' },
    { id: 'exportComposerInventory', title: 'Export Composer config inventory', command: 'zovoComposerview.exportComposerInventory' },
  ],
};

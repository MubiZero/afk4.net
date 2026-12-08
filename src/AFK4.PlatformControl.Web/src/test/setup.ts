import { GlobalRegistrator } from '@happy-dom/global-registrator';
import * as matchers from '@testing-library/jest-dom/matchers';
import { setupWebTests } from '../../../../scripts/testing/testDom';

await setupWebTests({
  registrator: GlobalRegistrator,
  url: 'http://localhost/',
  matchers,
  loadTestingLibrary: () => import('@testing-library/react'),
  storages: ['localStorage'],
  asyncUtilTimeout: true
});

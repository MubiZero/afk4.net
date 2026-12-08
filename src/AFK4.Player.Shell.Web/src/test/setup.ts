import { GlobalRegistrator } from '@happy-dom/global-registrator';
import * as matchers from '@testing-library/jest-dom/matchers';
import { setupWebTests } from '../../../../scripts/testing/testDom';

await setupWebTests({
  registrator: GlobalRegistrator,
  url: 'https://player.afk4.local/',
  matchers,
  loadTestingLibrary: () => import('@testing-library/react'),
  asyncUtilTimeout: true,
  reactActEnvironment: true
});

import { Route } from 'react-router-dom';

import {
  SettingsPage,
  SecuritySettingsPage,
  ModeSwitchPage,
  AccountDangerPage,
} from './index';

/**
 * Routes des paramètres et sécurité client (MS1 - rendues sous ClientLayout).
 */
export const settingsClientRoutes = (
  <>
    <Route path="/settings" element={<SettingsPage />} />
    <Route path="/settings/security" element={<SecuritySettingsPage />} />
    <Route path="/settings/mode" element={<ModeSwitchPage />} />
    <Route path="/settings/account" element={<AccountDangerPage />} />
    <Route path="/settings/danger" element={<AccountDangerPage />} />
    <Route path="/account/danger" element={<AccountDangerPage />} />
    <Route path="/mode-switch" element={<ModeSwitchPage />} />
  </>
);

/**
 * Routes de changement de mode côté commerçant (rendues sous MerchantLayout).
 */
export const settingsMerchantRoutes = (
  <>
    <Route path="/merchant/mode" element={<ModeSwitchPage />} />
  </>
);

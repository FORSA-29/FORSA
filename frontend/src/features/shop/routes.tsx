import { Route } from 'react-router-dom';

import { ShopEditPage } from './index';

/**
 * Routes de gestion de la boutique MS1 (rendues sous MerchantLayout).
 */
export const shopMerchantRoutes = (
  <>
    <Route path="/merchant/shop" element={<ShopEditPage />} />
    <Route path="/merchant/shop/edit" element={<ShopEditPage />} />
  </>
);

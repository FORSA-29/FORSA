import { Route } from 'react-router-dom';

import {
  ProfilePage,
  EditProfilePage,
  EditPhotoPage,
  ChangeEmailPage,
  ChangePhonePage,
  LocationPage,
} from './index';

/**
 * Routes du profil client (MS1 - Espace 2, rendues sous ClientLayout).
 */
export const profileClientRoutes = (
  <>
    <Route path="/location" element={<LocationPage />} />
    <Route path="/profile" element={<ProfilePage />} />
    <Route path="/profile/edit" element={<EditProfilePage />} />
    <Route path="/profile/photo" element={<EditPhotoPage />} />
    <Route path="/profile/email" element={<ChangeEmailPage />} />
    <Route path="/profile/phone" element={<ChangePhonePage />} />
    <Route path="/profile/location" element={<LocationPage />} />
  </>
);

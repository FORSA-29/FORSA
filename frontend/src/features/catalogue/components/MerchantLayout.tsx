
import React from 'react';
import { Outlet } from 'react-router-dom';
import { MerchantSidebar } from './MerchantSidebar';
import { MobileBottomNav } from '../../../components/layout/MobileBottomNav';

export const MerchantLayout: React.FC = () => (
  <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
    <MerchantSidebar />

    <main className="ml-[238px] min-h-screen px-[59px] pb-[calc(84px+env(safe-area-inset-bottom))] md:pb-[40px] pt-[37px]">
      <Outlet />
    </main>

    <MobileBottomNav variant="merchant" />
  </div>
);

export default MerchantLayout;


import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { Store, UserRound } from 'lucide-react';
import { MerchantSidebar } from './MerchantSidebar';

export const MerchantLayout: React.FC = () => (
  <div className="min-h-screen bg-[#FFFAF0] font-poppins text-[#0B2C25]">
    <MerchantSidebar variant="merchant" />

    {/* Mobile header identique à l'espace client */}
    <header className="sticky top-0 z-40 flex items-center justify-between bg-[#0B2C25] px-5 py-4 text-white md:hidden">
      <Link to="/merchant/account" className="text-xl font-extrabold tracking-wide">
        FORSA
      </Link>

      <div className="flex items-center gap-5">
        <Link to="/merchant/shop" aria-label="Ma boutique" className="hover:opacity-85 transition">
          <Store size={21} />
        </Link>

        <Link to="/merchant/account" aria-label="Mon compte" className="hover:opacity-85 transition">
          <UserRound size={21} />
        </Link>
      </div>
    </header>

    <main className="min-h-screen md:ml-[238px] px-4 sm:px-8 pt-[30px] pb-[40px] overflow-x-hidden">
      <Outlet />
    </main>
  </div>
);

export default MerchantLayout;

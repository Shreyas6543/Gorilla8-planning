import { BrowserRouter, Routes, Route } from "react-router-dom";
import { HomePage } from "./pages/HomePage";
import { ExpensesPage } from "./pages/ExpensesPage";
import { FinancePage } from "./pages/FinancePage";
import { LedgerPage } from "./pages/LedgerPage";
import { MarketingPage } from "./pages/MarketingPage";
import { FloorPlanPage } from "./pages/FloorPlanPage";
import { DesignPage } from "./pages/DesignPage";
import { WalkthroughPage } from "./pages/WalkthroughPage";
import { QrScansPage } from "./pages/QrScansPage";
import { TeamAccessPage } from "./pages/TeamAccessPage";
import { WalletAdminPage } from "./pages/WalletAdminPage";
import { BookingsPage } from "./pages/BookingsPage";
import { FoodBillingPage } from "./pages/FoodBillingPage";
import { BackupPage } from "./pages/BackupPage";
import { Gate } from "./components/Gate";
import { FurnitureLayoutProvider } from "./state/furnitureLayout";
import { AdminProvider } from "./state/adminAuth";
import { ViewerProvider } from "./state/viewerAuth";

// As of 2026-12-03, the customer-facing pages (coming-soon landing, wallet,
// privacy) live in a SEPARATE repo (gorilla8-site, gorilla8.app) — see
// Gate.tsx for where non-admin/viewer visitors actually get sent now (a
// hard cross-domain redirect, not a route in this app anymore).
function App() {
  return (
    <BrowserRouter>
      <AdminProvider>
        <ViewerProvider>
          <FurnitureLayoutProvider>
            <Routes>
              {/* Internal/business pages — gated, see components/Gate.tsx */}
              <Route path="/" element={<Gate><HomePage /></Gate>} />
              <Route path="/expenses" element={<Gate><ExpensesPage /></Gate>} />
              <Route path="/ledger" element={<Gate><LedgerPage /></Gate>} />
              <Route path="/finance" element={<Gate><FinancePage /></Gate>} />
              <Route path="/marketing" element={<Gate><MarketingPage /></Gate>} />
              <Route path="/floorplan" element={<Gate><FloorPlanPage /></Gate>} />
              <Route path="/design" element={<Gate><DesignPage /></Gate>} />
              <Route path="/walkthrough" element={<Gate><WalkthroughPage /></Gate>} />
              <Route path="/qr-scans" element={<Gate><QrScansPage /></Gate>} />
              {/* Gate-wrapped (need at least viewer), admin check happens inside the page itself */}
              <Route path="/wallet-admin" element={<Gate><WalletAdminPage /></Gate>} />
              <Route path="/bookings" element={<Gate><BookingsPage /></Gate>} />
              <Route path="/food-billing" element={<Gate><FoodBillingPage /></Gate>} />
              <Route path="/backup" element={<Gate><BackupPage /></Gate>} />

              {/* Public — no Gate */}
              <Route path="/team" element={<TeamAccessPage />} />
            </Routes>
          </FurnitureLayoutProvider>
        </ViewerProvider>
      </AdminProvider>
    </BrowserRouter>
  );
}

export default App;

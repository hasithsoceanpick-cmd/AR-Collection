import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { configured } from './lib/supabase';
import { AuthProvider, useAuth } from './lib/auth';
import Layout from './components/Layout';
import Login from './pages/Login';
import NoAccess from './pages/NoAccess';
import SetPassword from './pages/SetPassword';
import List from './pages/List';
import CollectionForm from './pages/CollectionForm';
import Detail from './pages/Detail';
import Photos from './pages/Photos';
import Users from './pages/Users';
import Account from './pages/Account';
import CustomerData from './pages/CustomerData';
import TransferForm from './pages/TransferForm';
import Deposits from './pages/Deposits';
import Pins from './pages/Pins';
import Reports from './pages/Reports';
import Bank from './pages/Bank';
import Chat from './pages/Chat';
import Backup from './pages/Backup';
import More from './pages/More';
import Overview from './pages/Overview';
import BcExport from './pages/BcExport';
import BcCheck from './pages/BcCheck';
import AdminOverview from './pages/AdminOverview';
import Dashboard from './pages/Dashboard';
import { CashList, CashForm, CashDetail, CashReceipt } from './pages/Cash';
import { MerchantPage, MerchantStatement, MerchantAdd } from './pages/Merchant';
import CardForm from './pages/CardForm';
import NotInBc from './pages/NotInBc';
import Aging from './pages/Aging';
import CustomerList from './pages/CustomerList';
import CustomerPage from './pages/CustomerPage';
import PayHerePage from './pages/PayHere';
import Today from './pages/Today';
import Settings from './pages/Settings';
import FollowUp from './pages/FollowUp';
import FollowUpPromises from './pages/FollowUpPromises';
import FollowUpOwners from './pages/FollowUpOwners';
import FollowUpNotes from './pages/FollowUpNotes';
import FollowUpReview from './pages/FollowUpReview';
import MyWeek from './pages/MyWeek';
import CreditLimits from './pages/CreditLimits';
import AnOverview from './pages/analysis/AnOverview';
import AnCustomers from './pages/analysis/AnCustomers';
import AnCustomer from './pages/analysis/AnCustomer';
import AnSkus from './pages/analysis/AnSkus';
import AnSku from './pages/analysis/AnSku';
import AnForecast from './pages/analysis/AnForecast';
import AnWatchlists from './pages/analysis/AnWatchlists';
import AnUploads from './pages/analysis/AnUploads';

function Gate() {
  const { session, loading, role, isAdmin, mustChangePassword } = useAuth();
  if (loading) return <div className="login"><p className="muted">Loading…</p></div>;
  if (!session) return <Login />;
  if (!role) return <NoAccess />;
  if (mustChangePassword) return <SetPassword />;
  const canCreate = role === 'sales' || role === 'finance';
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={role === 'executive' ? <Overview /> : role === 'finance' ? <Today /> : <List />} />
        <Route path="collections" element={<List />} />
        {(role === 'finance' || role === 'executive') && <Route path="overview" element={<Overview />} />}
        {role === 'finance' && <Route path="bc-export" element={<BcExport />} />}
        {role === 'finance' && <Route path="bc" element={<Navigate to="/bc-export" replace />} />}
        {/* removed 075: Close the month (Match BC numbers now on Export), Money in → Match, Bank rec */}
        {role === 'finance' && <Route path="bc-close" element={<Navigate to={{ pathname: '/bc-export', hash: '#match-bc' }} replace />} />}
        {role === 'finance' && <Route path="money-in" element={<Navigate to="/bank" replace />} />}
        {role === 'finance' && <Route path="settings" element={<Settings />} />}
        {['finance', 'sales', 'executive'].includes(role) && <Route path="followup" element={<FollowUp key="main" />} />}
        {['finance', 'sales', 'executive'].includes(role) && <Route path="followup/review" element={<FollowUpReview />} />}
        {['finance', 'sales', 'executive'].includes(role) && <Route path="followup/week" element={<MyWeek />} />}
        {['finance', 'sales', 'executive'].includes(role) && <Route path="followup/promises" element={<FollowUpPromises />} />}
        {['finance', 'sales', 'executive'].includes(role) && <Route path="followup/notes" element={<FollowUpNotes />} />}
        {role === 'finance' && <Route path="followup/staff" element={<FollowUp staff key="staff" />} />}
        {role === 'finance' && <Route path="followup/owners" element={<FollowUpOwners />} />}
        {(role === 'finance' || role === 'executive') && <Route path="bc-check" element={<BcCheck />} />}
        {(role === 'finance' || role === 'executive') && <Route path="bank-rec" element={<Navigate to="/reports" replace />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="cash" element={<CashList />} />}
        {role === 'sales' && <Route path="cash/new" element={<CashForm />} />}
        {role === 'sales' && <Route path="cash/:id/edit" element={<CashForm />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="cash/:id" element={<CashDetail />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="cash/:id/receipt" element={<CashReceipt />} />}
        {canCreate && <Route path="new" element={<CollectionForm />} />}
        <Route path="c/:id" element={<Detail />} />
        {canCreate && <Route path="c/:id/edit" element={<CollectionForm />} />}
        {canCreate && <Route path="customers" element={<CustomerData />} />}
        {canCreate && <Route path="transfer" element={<TransferForm />} />}
        {canCreate && <Route path="card" element={<CardForm />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="merchant" element={<MerchantPage />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="merchant/s/:id" element={<MerchantStatement />} />}
        {role === 'finance' && <Route path="merchant/new" element={<MerchantAdd />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="payhere" element={<PayHerePage />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="not-in-bc" element={<NotInBc />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="aging" element={<Aging />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="customer-list" element={<CustomerList />} />}
        {['sales', 'finance', 'executive'].includes(role) && <Route path="customer/:no" element={<CustomerPage />} />}
        {(role === 'driver' || role === 'finance' || role === 'executive') && <Route path="deposits" element={<Deposits />} />}
        {['driver', 'sales', 'finance'].includes(role) && <Route path="pins" element={<Pins />} />}
        {(role === 'finance' || role === 'executive') && (<>
          <Route path="analysis" element={<AnOverview />} />
          <Route path="analysis/customers" element={<AnCustomers />} />
          <Route path="analysis/customer/:no" element={<AnCustomer />} />
          <Route path="analysis/skus" element={<AnSkus />} />
          <Route path="analysis/sku/:item" element={<AnSku />} />
          <Route path="analysis/forecast" element={<AnForecast />} />
          <Route path="analysis/watchlists" element={<AnWatchlists />} />
          <Route path="analysis/uploads" element={<AnUploads />} />
        </>)}
        <Route path="reports" element={<Reports />} />
        {role === 'finance' && <Route path="bank" element={<Bank />} />}
        <Route path="more" element={<More />} />
        <Route path="chat" element={<Chat />} />
        {role === 'finance' && isAdmin && <Route path="backup" element={<Backup />} />}
        {role === 'finance' && isAdmin && <Route path="admin" element={<AdminOverview />} />}
        {['finance', 'sales', 'executive'].includes(role) && <Route path="dashboard" element={<Dashboard />} />}
        {role === 'finance' && isAdmin && <Route path="credit-limits" element={<CreditLimits />} />}
        {role === 'finance' && <Route path="photos" element={<Photos />} />}
        {role === 'finance' && <Route path="users" element={<Users />} />}
        <Route path="account" element={<Account />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export default function App() {
  if (!configured) {
    return (
      <div className="login"><div className="login-card">
        <span className="brand-bars big" aria-hidden="true"><i /><i /><i /></span>
        <h1>Almost ready</h1>
        <p>This site isn't connected to Supabase yet. In Netlify, add the environment variables
          <code> VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then redeploy.</p>
      </div></div>
    );
  }
  return (
    <BrowserRouter>
      <AuthProvider><Gate /></AuthProvider>
    </BrowserRouter>
  );
}

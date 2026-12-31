import React, { Suspense } from "react";
import { Switch, Route, useLocation, useSearch } from "wouter";
import { JobNavigationRouter } from "@/contexts/job-navigation";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/auth-context";
import { AppLayout } from "@/components/layout/app-layout";
import { ErrorBoundary } from "@/components/error-boundary";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { ThemeProvider } from "@/contexts/theme-context";
import { Loader2 } from "lucide-react";

const Login = React.lazy(() => import("@/pages/login"));
const Attention = React.lazy(() => import("@/components/fleet/health-lists").then(m=>({default:m.AttentionList})));
const Changes=React.lazy(()=>import('@/pages/changes'));
const Topology=React.lazy(()=>import('@/pages/topology'));
const Governance=React.lazy(()=>import('@/pages/governance'));
const ScopedFleet=React.lazy(()=>import('@/pages/scoped-fleet'));
const Dashboard = React.lazy(() => import("@/pages/dashboard"));
const Routers = React.lazy(() => import("@/pages/routers"));
const Groups = React.lazy(() => import("@/pages/groups"));
const Snippets = React.lazy(() => import("@/pages/snippets"));
const JobsList = React.lazy(() => import("@/pages/jobs/index"));
const NewJob = React.lazy(() => import("@/pages/jobs/new"));
const Templates = React.lazy(() => import("@/pages/jobs/templates"));
const JobDetail = React.lazy(() => import("@/pages/jobs/detail"));
const Users = React.lazy(() => import("@/pages/users"));
const SchedulerList = React.lazy(() => import("@/pages/scheduler/index"));
const NewSchedule = React.lazy(() => import("@/pages/scheduler/new"));
const SavedTargets = React.lazy(() => import("@/pages/scheduler/targets"));
const Credentials = React.lazy(() => import("@/pages/credentials"));
const DeviceOverview = React.lazy(() => import("@/pages/device-overview"));
const RouterTerminal = React.lazy(() => import("@/pages/router-terminal"));
const Operations = React.lazy(() => import("@/pages/operations"));
const AdminTerminals = React.lazy(() => import("@/pages/admin-terminals"));
const Backups = React.lazy(() => import("@/pages/backups"));
const Drift = React.lazy(() => import("@/pages/drift"));
const Upgrades = React.lazy(() => import("@/pages/upgrades"));
const FirmwareInventory = React.lazy(() => import("@/pages/firmware-inventory"));
const AlertsCenter = React.lazy(() => import("@/pages/alerts"));
const AuditLog = React.lazy(() => import("@/pages/audit"));
const Security = React.lazy(() => import("@/pages/security"));
const NotFound = React.lazy(() => import("@/pages/not-found"));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    },
  },
});

function PageLoader() {
  return (
    <div className="min-h-screen bg-background flex items-center justify-center">
      <Loader2 className="w-8 h-8 text-primary animate-spin" />
    </div>
  );
}

function ProtectedRoute({ component: Component }: { component: React.ComponentType }) {
  const { user, isLoading } = useAuth();
  const [path, setLocation] = useLocation();

  React.useEffect(() => {
    if (!isLoading && !user) {
      setLocation("/login");
    }
  }, [isLoading, user, setLocation]);

  if (isLoading) {
    return <PageLoader />;
  }

  if (!user) {
    return null;
  }

  return (
    <AppLayout>
      {user.scoped && Component!==Security && Component!==Topology && Component!==Governance && Component!==RouterTerminal && Component!==FirmwareInventory ? <ScopedFleet key={path}/> : <Component />}
    </AppLayout>
  );
}

const ProtectedGovernance=()=><ProtectedRoute component={Governance}/>;
const ProtectedDashboard = () => <ProtectedRoute component={Dashboard} />;
const ProtectedRouters = () => <ProtectedRoute component={Routers} />;
const ProtectedGroups = () => <ProtectedRoute component={Groups} />;
const ProtectedSnippets = () => <ProtectedRoute component={Snippets} />;
const ProtectedJobsList = () => <ProtectedRoute component={JobsList} />;
function ProtectedNewJob() {
  const { user } = useAuth();
  const search = useSearch();
  return <ProtectedRoute key={`${user?.id}:${user?.accessRevision}:${search}`} component={NewJob} />;
}
const ProtectedTemplates = () => <ProtectedRoute component={Templates} />;
const ProtectedJobDetail = () => <ProtectedRoute component={JobDetail} />;
const ProtectedSchedulerList = () => <ProtectedRoute component={SchedulerList} />;
// A different job or schedule is a different form, never the last one's edits.
function ProtectedNewSchedule() {
  const { user } = useAuth();
  const search = useSearch();
  return <ProtectedRoute key={`${user?.id}:${user?.accessRevision}:${search}`} component={NewSchedule} />;
}
const ProtectedSavedTargets = () => <ProtectedRoute component={SavedTargets} />;
const ProtectedUsers = () => <ProtectedRoute component={Users} />;
const ProtectedCredentials = () => <ProtectedRoute component={Credentials} />;
const ProtectedDeviceOverview = () => <ProtectedRoute component={DeviceOverview} />;
const ProtectedRouterTerminal = () => <ProtectedRoute component={RouterTerminal} />;
const ProtectedOperations = () => <ProtectedRoute component={Operations} />;
const ProtectedAdminTerminals = () => <ProtectedRoute component={AdminTerminals} />;
const ProtectedBackups = () => <ProtectedRoute component={Backups} />;
const ProtectedDrift = () => <ProtectedRoute component={Drift} />;
const ProtectedUpgrades = () => <ProtectedRoute component={Upgrades} />;
const ProtectedFirmware = () => <ProtectedRoute component={FirmwareInventory} />;
const ProtectedAttention = () => <ProtectedRoute component={Attention} />;
const ProtectedAlerts = () => <ProtectedRoute component={AlertsCenter} />;
const ProtectedAudit = () => <ProtectedRoute component={AuditLog} />;
const ProtectedSecurity = () => <ProtectedRoute component={Security} />;

function Router() {
  return (
    <Suspense fallback={<PageLoader />}>
      <Switch>
        <Route path="/login" component={Login} />
        <Route path="/" component={ProtectedDashboard} />
        <Route path="/topology"><ProtectedRoute component={Topology}/></Route>
        <Route path="/changes/:id?"><ProtectedRoute component={Changes}/></Route>
        <Route path="/routers" component={ProtectedRouters} />
        <Route path="/groups" component={ProtectedGroups} />
        <Route path="/snippets" component={ProtectedSnippets} />
        <Route path="/jobs" component={ProtectedJobsList} />
        <Route path="/jobs/new" component={ProtectedNewJob} />
        <Route path="/jobs/templates" component={ProtectedTemplates} />
        <Route path="/jobs/:id" component={ProtectedJobDetail} />
        <Route path="/scheduler" component={ProtectedSchedulerList} />
        <Route path="/scheduler/new" component={ProtectedNewSchedule} />
        <Route path="/scheduler/targets" component={ProtectedSavedTargets} />
        <Route path="/credentials" component={ProtectedCredentials} />
        <Route path="/routers/:id/terminal" component={ProtectedRouterTerminal} />
        <Route path="/routers/:id" component={ProtectedDeviceOverview} />
        <Route path="/admin/operations" component={ProtectedOperations} />
        <Route path="/admin/terminals" component={ProtectedAdminTerminals} />
        <Route path="/users" component={ProtectedUsers} />
        <Route path="/backups" component={ProtectedBackups} />
        <Route path="/drift" component={ProtectedDrift} />
        <Route path="/upgrades" component={ProtectedUpgrades} />
        <Route path="/firmware" component={ProtectedFirmware} />
        <Route path="/attention/:kind" component={ProtectedAttention} />
        <Route path="/governance" component={ProtectedGovernance} />
        <Route path="/alerts" component={ProtectedAlerts} />
        <Route path="/audit" component={ProtectedAudit} />
        <Route path="/security" component={ProtectedSecurity} />
        <Route component={NotFound} />
      </Switch>
    </Suspense>
  );
}

function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <TooltipProvider>
          <ThemeProvider>
          <AuthProvider>
            <ConfirmProvider>
              <JobNavigationRouter>
                <Router />
              </JobNavigationRouter>
              <Toaster />
            </ConfirmProvider>
          </AuthProvider>
          </ThemeProvider>
        </TooltipProvider>
      </QueryClientProvider>
    </ErrorBoundary>
  );
}

export default App;

import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { AuthProvider } from "@/hooks/useAuth";
import ErrorBoundary from "@/components/ui/error-boundary";
import ProtectedRoute from "@/components/auth/ProtectedRoute";
import { lazy, Suspense } from "react";
import { ThemeProvider } from "next-themes";

const Index = lazy(() => import("./pages/Index"));
const AuthPage = lazy(() => import("./components/auth/AuthPage"));
const ResetPasswordPage = lazy(() => import("./components/auth/ResetPasswordPage"));
const ConfirmarEmailPage = lazy(() => import("./components/auth/ConfirmarEmailPage"));
const Unauthorized = lazy(() => import("./pages/Unauthorized"));
const SalaVisita = lazy(() => import("./pages/SalaVisita"));
const AvaliarVisita = lazy(() => import("./pages/AvaliarVisita"));
const UserManagement = lazy(() => import("./pages/admin/UserManagement"));
const Leads = lazy(() => import("./pages/admin/Leads"));
const Corretores = lazy(() => import("./pages/admin/Corretores"));
const Empreendimentos = lazy(() => import("./pages/admin/Empreendimentos"));
const Visitas = lazy(() => import("./pages/admin/Visitas"));
const Vendas = lazy(() => import("./pages/admin/Vendas"));
const Comunicacoes = lazy(() => import("./pages/admin/Comunicacoes"));
const Relatorios = lazy(() => import("./pages/admin/Relatorios"));
const Configuracoes = lazy(() => import("./pages/admin/Configuracoes"));
const SincronizacaoWordpress = lazy(() => import("./pages/admin/SincronizacaoWordpress"));
const Analytics = lazy(() => import("./pages/admin/Analytics"));
const Monitoring = lazy(() => import("./pages/admin/Monitoring"));
const AIAgents = lazy(() => import("./pages/admin/AIAgents"));
const CRM = lazy(() => import("./pages/admin/CRM"));
const MinhasComissoes = lazy(() => import("./pages/corretor/MinhasComissoes"));
const Perfil = lazy(() => import("./pages/corretor/Perfil"));
const NotFound = lazy(() => import("./pages/NotFound"));
const Hoje = lazy(() => import("./pages/comercial/Hoje"));
const LeadsGrade = lazy(() => import("./pages/comercial/Leads"));
const LeadPerfil = lazy(() => import("./pages/comercial/LeadPerfil"));
const Agenda = lazy(() => import("./pages/comercial/Agenda"));
const AjustesComercial = lazy(() => import("./pages/comercial/Ajustes"));
const Conversas = lazy(() => import("./pages/comercial/Conversas"));
const AppCorretor = lazy(() => import("./pages/app/AppCorretor"));

const queryClient = new QueryClient();

const App = () => (
  <ErrorBoundary>
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false} disableTransitionOnChange>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter>
            <Suspense fallback={<div className="h-screen w-full flex items-center justify-center text-primary font-medium">Carregando...</div>}>
              <Routes>
                {/* Public Routes */}
                <Route path="/auth" element={<AuthPage />} />
                <Route path="/reset-password" element={<ResetPasswordPage />} />
                {/* Links dos e-mails de login (confirmar cadastro, entrar por link, trocar e-mail) */}
                <Route path="/auth/confirm" element={<ConfirmarEmailPage />} />
                <Route path="/unauthorized" element={<Unauthorized />} />
                {/* Sala MeMude: link pessoal da visita online (sem login) */}
                <Route path="/sala/:token" element={<SalaVisita />} />
                {/* Avaliação do atendimento pelo cliente (sem login) */}
                <Route path="/avaliar/:token" element={<AvaliarVisita />} />

                {/* Protected Routes */}
                <Route path="/" element={
                  <ProtectedRoute>
                    <Index />
                  </ProtectedRoute>
                } />

                {/* Admin Routes */}
                <Route path="/admin/users" element={
                  <ProtectedRoute requireAdmin>
                    <UserManagement />
                  </ProtectedRoute>
                } />
                <Route path="/dashboard" element={
                  <ProtectedRoute>
                    <Index semRedirecionar />
                  </ProtectedRoute>
                } />

                {/* Leads e Visitas (equipe comercial: admin, SDR e closer) */}
                <Route path="/hoje" element={
                  <ProtectedRoute requireComercial>
                    <Hoje />
                  </ProtectedRoute>
                } />
                <Route path="/leads" element={
                  <ProtectedRoute requireComercial>
                    <LeadsGrade />
                  </ProtectedRoute>
                } />
                <Route path="/leads/classico" element={
                  <ProtectedRoute requireAdmin>
                    <Leads />
                  </ProtectedRoute>
                } />
                <Route path="/leads/:id" element={
                  <ProtectedRoute requireComercial>
                    <LeadPerfil />
                  </ProtectedRoute>
                } />
                <Route path="/conversas" element={
                  <ProtectedRoute requireComercial>
                    <Conversas />
                  </ProtectedRoute>
                } />
                {/* App do corretor (PWA): conversas, convites "Cliente novo", agenda e funil */}
                <Route path="/app/*" element={
                  <ProtectedRoute>
                    <AppCorretor />
                  </ProtectedRoute>
                } />
                <Route path="/agenda" element={
                  <ProtectedRoute requireComercial>
                    <Agenda />
                  </ProtectedRoute>
                } />
                <Route path="/comercial/ajustes" element={
                  <ProtectedRoute requireAdmin>
                    <AjustesComercial />
                  </ProtectedRoute>
                } />
                <Route path="/crm" element={
                  <ProtectedRoute requireComercial>
                    <CRM />
                  </ProtectedRoute>
                } />
                <Route path="/corretores" element={
                  <ProtectedRoute requireComercial>
                    <Corretores />
                  </ProtectedRoute>
                } />
                <Route path="/empreendimentos" element={
                  <ProtectedRoute requireComercial>
                    <Empreendimentos />
                  </ProtectedRoute>
                } />
                <Route path="/visitas" element={
                  <ProtectedRoute requireComercial>
                    <Visitas />
                  </ProtectedRoute>
                } />
                <Route path="/vendas" element={
                  <ProtectedRoute requireComercial>
                    <Vendas />
                  </ProtectedRoute>
                } />
                <Route path="/comunicacoes" element={
                  <ProtectedRoute requireAdmin>
                    <Comunicacoes />
                  </ProtectedRoute>
                } />
                <Route path="/relatorios" element={
                  <ProtectedRoute requireAdmin>
                    <Relatorios />
                  </ProtectedRoute>
                } />
                <Route path="/sincronizacao-wordpress" element={
                  <ProtectedRoute requireAdmin>
                    <SincronizacaoWordpress />
                  </ProtectedRoute>
                } />
                <Route path="/configuracoes" element={
                  <ProtectedRoute requireAdmin>
                    <Configuracoes />
                  </ProtectedRoute>
                } />
                <Route path="/admin/analytics" element={
                  <ProtectedRoute requireAdmin>
                    <Analytics />
                  </ProtectedRoute>
                } />
                <Route path="/admin/monitoring" element={
                  <ProtectedRoute requireAdmin>
                    <Monitoring />
                  </ProtectedRoute>
                } />
                <Route path="/admin/ai-agents" element={
                  <ProtectedRoute requireAdmin>
                    <AIAgents />
                  </ProtectedRoute>
                } />

                {/* Corretor Routes */}
                {/* Portal antigo do corretor: tudo isso agora fica no app (/app), que não mostra o telefone do cliente */}
                <Route path="/meus-leads" element={<Navigate to="/app/clientes" replace />} />
                <Route path="/minhas-visitas" element={<Navigate to="/app/agenda" replace />} />
                <Route path="/minhas-comissoes" element={
                  <ProtectedRoute requireCorretor>
                    <MinhasComissoes />
                  </ProtectedRoute>
                } />
                <Route path="/perfil" element={
                  <ProtectedRoute>
                    <Perfil />
                  </ProtectedRoute>
                } />

                {/* Redirects for common typos/shortcuts */}
                <Route path="/ai-agents" element={<Navigate to="/admin/ai-agents" replace />} />
                <Route path="/ai-agentes" element={<Navigate to="/admin/ai-agents" replace />} />

                {/* 404 Route */}
                <Route path="*" element={<NotFound />} />
              </Routes>
            </Suspense>
          </BrowserRouter>
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
    </ThemeProvider>
  </ErrorBoundary>
);

export default App;

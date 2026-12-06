import { MotionConfig } from 'framer-motion';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Shell } from './components/Shell.js';
import { AnalyticsPage } from './routes/AnalyticsPage.js';
import { ChaosPage } from './routes/ChaosPage.js';
import { EvidencePage } from './routes/EvidencePage.js';
import { MissionPage } from './routes/MissionPage.js';
import { ProofPage } from './routes/ProofPage.js';
import { ReplayPage } from './routes/ReplayPage.js';
import { StyleguidePage } from './routes/StyleguidePage.js';

export function AppRoutes({ disableWsConnect = false }: { disableWsConnect?: boolean }) {
  return (
    <Routes>
      <Route element={<Shell disableWsConnect={disableWsConnect} />}>
        <Route path="/" element={<Navigate to="/mission" replace />} />
        <Route path="/mission" element={<MissionPage />} />
        <Route path="/analytics" element={<AnalyticsPage />} />
        <Route path="/chaos" element={<ChaosPage />} />
        <Route path="/replay" element={<ReplayPage />} />
        <Route path="/evidence" element={<EvidencePage />} />
        <Route path="/proof" element={<ProofPage />} />
        <Route path="/styleguide" element={<StyleguidePage />} />
        <Route path="*" element={<Navigate to="/mission" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <AppRoutes />
      </BrowserRouter>
    </MotionConfig>
  );
}

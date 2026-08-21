import { Navigate, Route, Routes } from 'react-router-dom'
import { loadAuth } from './auth.ts'
import { DesktopPage } from './pages/Desktop.tsx'
import { DevicesPage } from './pages/Devices.tsx'
import { LoginPage } from './pages/Login.tsx'
import type { ReactNode } from 'react'

function RequireAuth({ children }: { children: ReactNode }) {
  if (!loadAuth()) return <Navigate to="/login" replace />
  return children
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/"
        element={
          <RequireAuth>
            <DevicesPage />
          </RequireAuth>
        }
      />
      <Route
        path="/desktop/:deviceId"
        element={
          <RequireAuth>
            <DesktopPage />
          </RequireAuth>
        }
      />
    </Routes>
  )
}

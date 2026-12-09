'use client';

import { Suspense } from 'react';
import { AuthCard } from '@/components/auth-card';

export default function LoginPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page" />}>
      <AuthCard defaultTab="login" />
    </Suspense>
  );
}
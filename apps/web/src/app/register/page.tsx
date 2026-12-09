'use client';

import { Suspense } from 'react';
import { AuthCard } from '@/components/auth-card';

export default function RegisterPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-page" />}>
      <AuthCard defaultTab="register" />
    </Suspense>
  );
}
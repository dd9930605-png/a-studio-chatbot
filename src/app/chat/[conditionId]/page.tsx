'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';

export default function LegacyChatRedirect() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/pre');
  }, [router]);

  return (
    <div className="flex min-h-screen items-center justify-center">
      <p className="text-gray-600">正在進入實驗...</p>
    </div>
  );
}

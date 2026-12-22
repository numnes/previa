import { DEMO_SCRIPT_STATIC_PARAMS } from '@/demo/fixtures';
import ScriptDetailClient from './ScriptDetailClient';

export function generateStaticParams() {
  if (process.env.NEXT_PUBLIC_DEMO === '1') {
    return DEMO_SCRIPT_STATIC_PARAMS;
  }
  return [];
}

export default function ScriptDetailPage() {
  return <ScriptDetailClient />;
}

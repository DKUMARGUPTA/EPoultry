import WeatherClient from '@/components/weather-client';
import { redirect } from 'next/navigation';
import { getSessionUser } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function WeatherPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  return (
    <>
      <div className="page-title">Weather Advisor</div>
      <div className="page-sub">
        Location-aware advisories for every running batch — heat-stress THI watch, brooding temperature checks,
        monsoon litter/feed protocols, cold-wave and vaccination-timing guidance. Adjusted to each flock's age,
        feed phase and your vaccination practice.
      </div>
      <WeatherClient />
    </>
  );
}

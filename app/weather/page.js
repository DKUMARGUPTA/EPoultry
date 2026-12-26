import WeatherClient from '@/components/weather-client';

export const dynamic = 'force-dynamic';

export default function WeatherPage() {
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

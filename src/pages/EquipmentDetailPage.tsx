import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Activity, ArrowLeft } from 'lucide-react';
import { useApp } from '../app/AppContext';
import { Badge } from '../components/ui/Badge';
import { Button } from '../components/ui/Button';
import { DemoModeBanner } from '../components/ui/DemoModeBanner';

export const EquipmentDetailPage: React.FC = () => {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { equipment, setSelectedSystemId, alarms } = useApp();

  const item = equipment.find((e) => e.id === id);

  if (!item) {
    return (
      <div className="rounded-lg border border-[#E3E9E4] bg-white p-8 text-center">
        <p className="text-sm font-semibold text-[#26343A]">Equipment not found</p>
        <p className="mt-1 text-xs text-[#74817B]">
          No asset with ID <span className="font-mono">{id}</span> exists in the hardware registry.
        </p>
        <div className="mt-4">
          <Button onClick={() => navigate('/equipment')}>Back to Equipment</Button>
        </div>
      </div>
    );
  }

  const relatedAlarms = alarms.filter((a) => a.equipmentId === item.id);

  const openInScada = () => {
    if (item.scadaSystemId) {
      setSelectedSystemId(item.scadaSystemId);
    }
    navigate('/operations');
  };

  return (
    <div className="space-y-5">
      <DemoModeBanner />

      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E3E9E4] pb-4">
        <div>
          <Link
            to="/equipment"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#74817B] hover:text-[#26343A]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Equipment
          </Link>
          <div className="mt-2 flex flex-wrap items-center gap-2.5">
            <span className="rounded border border-[#DCE3DD] bg-white px-2 py-0.5 font-mono text-xs font-semibold text-[#26343A]">
              {item.id}
            </span>
            <h1 className="text-xl font-semibold text-[#26343A]">{item.name}</h1>
            <Badge
              tone={
                item.status === 'Operational'
                  ? 'green'
                  : item.status === 'Warning'
                    ? 'orange'
                    : item.status === 'Offline'
                      ? 'red'
                      : 'neutral'
              }
              dot
            >
              {item.status}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-[#74817B]">
            {item.type} · {item.location} · Mode: {item.operatingMode}
          </p>
        </div>

        {item.scadaSystemId && (
          <Button variant="primary" onClick={openInScada}>
            <Activity className="h-4 w-4" />
            View in Live Operations
          </Button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Simulated Metrics */}
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 lg:col-span-7">
          <div className="gsv-section-head -mx-4 -mt-4 flex items-center justify-between rounded-t-[7px] px-4 py-3">
            <h2 className="gsv-heading">Live Telemetry Snapshot</h2>
            <Badge tone="neutral">LIVE METRICS</Badge>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {item.simulatedMetrics.map((m) => (
              <div
                key={m.label}
                className="rounded-md border border-[#E3E9E4] bg-[#FAFBF9] p-3"
              >
                <p className="text-[11px] text-[#74817B]">{m.label}</p>
                <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#26343A]">
                  {m.value} {m.unit ?? ''}
                </p>
              </div>
            ))}
          </div>
        </section>

        {/* Nameplate Specifications */}
        <section className="rounded-lg border border-[#D4E2CF] bg-white p-4 lg:col-span-5">
          <div className="gsv-section-head -mx-4 -mt-4 mb-3 rounded-t-[7px] px-4 py-3">
            <h2 className="gsv-heading">Asset Specifications</h2>
          </div>
          <dl className="space-y-2.5 text-xs">
            <div className="flex justify-between">
              <dt className="text-[#74817B]">Manufacturer</dt>
              <dd className="font-medium text-[#26343A]">{item.specs.manufacturer}</dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-[#74817B]">Model</dt>
              <dd className="font-mono text-[#26343A]">{item.specs.model}</dd>
            </div>
            {item.specs.ratedPower && (
              <div className="flex justify-between">
                <dt className="text-[#74817B]">Rated Power</dt>
                <dd className="font-mono text-[#26343A]">{item.specs.ratedPower}</dd>
              </div>
            )}
            {item.specs.ratedVoltage && (
              <div className="flex justify-between">
                <dt className="text-[#74817B]">Rated Voltage</dt>
                <dd className="font-mono text-[#26343A]">{item.specs.ratedVoltage}</dd>
              </div>
            )}
            {item.specs.capacity && (
              <div className="flex justify-between">
                <dt className="text-[#74817B]">Capacity</dt>
                <dd className="font-mono text-[#26343A]">{item.specs.capacity}</dd>
              </div>
            )}
            {item.specs.firmwareVersion && (
              <div className="flex justify-between">
                <dt className="text-[#74817B]">Firmware</dt>
                <dd className="font-mono text-[#26343A]">{item.specs.firmwareVersion}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-[#74817B]">Last Communication</dt>
              <dd className="font-mono text-[#26343A]">{item.lastCommunication}</dd>
            </div>
          </dl>
        </section>
      </div>

      {/* Equipment Alarms */}
      <section className="rounded-lg border border-[#D4E2CF] bg-white">
        <div className="gsv-section-head rounded-t-[7px] px-4 py-3">
          <h2 className="gsv-heading">Equipment Alarm History</h2>
        </div>
        {relatedAlarms.length === 0 ? (
          <div className="px-4 py-6 text-xs text-[#74817B]">
            No alarms recorded for {item.id} in the current demo session.
          </div>
        ) : (
          <div className="divide-y divide-[#EEF2EE]">
            {relatedAlarms.map((alarm) => (
              <div key={alarm.id} className="flex items-center justify-between px-4 py-3 text-xs">
                <div>
                  <span className="font-mono font-semibold text-[#26343A]">{alarm.id}</span>
                  <span className="ml-2 text-[#26343A]">{alarm.description}</span>
                </div>
                <Badge
                  tone={
                    alarm.status === 'Active'
                      ? 'orange'
                      : alarm.status === 'Acknowledged'
                        ? 'neutral'
                        : 'green'
                  }
                >
                  {alarm.status}
                </Badge>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

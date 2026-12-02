import React, { useState } from 'react';
import { Building2, Home, Plus } from 'lucide-react';
import { useApp } from '../../app/AppContext';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { Select } from '../ui/Select';

interface AddBlockModalProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (systemId: string) => void;
}

const AddBlockForm: React.FC<{ onClose: () => void; onCreated?: (systemId: string) => void }> = ({
  onClose,
  onCreated,
}) => {
  const { addBlock } = useApp();
  const [name, setName] = useState('');
  const [controllerTag, setControllerTag] = useState('');
  const [sourceCap, setSourceCap] = useState('25000');
  const [destCap, setDestCap] = useState('20000');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Please enter a block name.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      const created = await addBlock({
        name: name.trim(),
        controllerTag: controllerTag.trim() || undefined,
        sourceCapacityLiters: Number(sourceCap) || 25000,
        destCapacityLiters: Number(destCap) || 20000,
      });
      onClose();
      if (created && onCreated) {
        onCreated(created.systemId);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create block.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div>
        <label htmlFor="block-name" className="block text-xs font-medium text-[#1E2B30]">
          Block Name
        </label>
        <div className="relative mt-1">
          <Building2 className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
          <input
            id="block-name"
            type="text"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Block A, North Wing, Main Tower"
            className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-8 pr-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      <div>
        <label htmlFor="block-ctrl" className="block text-xs font-medium text-[#1E2B30]">
          ESP32 / Controller Tag <span className="text-[#74817B]">(optional)</span>
        </label>
        <input
          id="block-ctrl"
          type="text"
          value={controllerTag}
          onChange={(e) => setControllerTag(e.target.value)}
          placeholder="Auto-generated if blank (e.g. CTRL-A-01)"
          className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="src-cap" className="block text-xs font-medium text-[#1E2B30]">
            Ground Sump Tank (L)
          </label>
          <input
            id="src-cap"
            type="number"
            min={500}
            step={500}
            value={sourceCap}
            onChange={(e) => setSourceCap(e.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="dst-cap" className="block text-xs font-medium text-[#1E2B30]">
            Roof Overhead Tank (L)
          </label>
          <input
            id="dst-cap"
            type="number"
            min={500}
            step={500}
            value={destCap}
            onChange={(e) => setDestCap(e.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" size="sm" disabled={submitting}>
          <Plus className="h-3.5 w-3.5" />
          {submitting ? 'Adding…' : 'Add Block'}
        </Button>
      </div>
    </form>
  );
};

export const AddBlockModal: React.FC<AddBlockModalProps> = ({ open, onClose, onCreated }) => (
  <Modal
    open={open}
    onClose={onClose}
    title="Add Apartment Block"
    subtitle="Creates a dual-tank system (Sump + Roof) initialized at zero."
  >
    {open && <AddBlockForm onClose={onClose} onCreated={onCreated} />}
  </Modal>
);

interface AddHouseModalProps {
  open: boolean;
  onClose: () => void;
  defaultSystemId?: string;
}

const AddHouseForm: React.FC<{ onClose: () => void; defaultSystemId?: string }> = ({
  onClose,
  defaultSystemId,
}) => {
  const { scadaSystems, activeScadaSystem, addHouse } = useApp();
  const blocks = Object.values(scadaSystems);
  const [targetBlockId, setTargetBlockId] = useState(
    defaultSystemId || activeScadaSystem?.systemId || blocks[0]?.systemId || ''
  );
  const [houseName, setHouseName] = useState('');
  const [floorLabel, setFloorLabel] = useState('');
  const [burstLimit, setBurstLimit] = useState('120');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetBlockId) {
      setError('Add a block first before adding a house.');
      return;
    }
    if (!houseName.trim()) {
      setError('Please enter a house name or flat number.');
      return;
    }
    setError('');
    setSubmitting(true);
    try {
      await addHouse(targetBlockId, {
        houseName: houseName.trim(),
        floorLabel: floorLabel.trim() || undefined,
        shortWindowLimitLiters: Number(burstLimit) || 120,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add house.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div>
        <label htmlFor="house-block" className="block text-xs font-medium text-[#1E2B30]">
          Target Block
        </label>
        <Select
          id="house-block"
          size="md"
          wrapperClassName="mt-1 w-full"
          value={targetBlockId}
          onChange={(e) => setTargetBlockId(e.target.value)}
          className="font-normal"
        >
          {blocks.length === 0 ? (
            <option value="">No blocks configured</option>
          ) : (
            blocks.map((b) => (
              <option key={b.systemId} value={b.systemId}>
                {b.blockCode}
              </option>
            ))
          )}
        </Select>
      </div>

      <div>
        <label htmlFor="house-name" className="block text-xs font-medium text-[#1E2B30]">
          House / Unit Name
        </label>
        <div className="relative mt-1">
          <Home className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#74817B]" />
          <input
            id="house-name"
            type="text"
            autoFocus
            value={houseName}
            onChange={(e) => setHouseName(e.target.value)}
            placeholder="e.g. House 1, Flat 101"
            className="h-9 w-full rounded-md border border-[#DCE3DD] bg-white pl-8 pr-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor="house-floor" className="block text-xs font-medium text-[#1E2B30]">
            Floor / Zone <span className="text-[#74817B]">(optional)</span>
          </label>
          <input
            id="house-floor"
            type="text"
            value={floorLabel}
            onChange={(e) => setFloorLabel(e.target.value)}
            placeholder="e.g. Ground, 1st"
            className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
        <div>
          <label htmlFor="house-limit" className="block text-xs font-medium text-[#1E2B30]">
            Burst Threshold (L)
          </label>
          <input
            id="house-limit"
            type="number"
            min={10}
            step={10}
            value={burstLimit}
            onChange={(e) => setBurstLimit(e.target.value)}
            className="mt-1 h-9 w-full rounded-md border border-[#DCE3DD] bg-white px-3 font-mono text-xs text-[#26343A] focus:border-[#4E9B2A] focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#F3C4C1] bg-[#FDECEA] px-3 py-2 text-xs text-[#A82019]">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-2 pt-2">
        <Button type="button" variant="secondary" size="sm" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={submitting || blocks.length === 0}
        >
          <Plus className="h-3.5 w-3.5" />
          {submitting ? 'Adding…' : 'Add House'}
        </Button>
      </div>
    </form>
  );
};

export const AddHouseModal: React.FC<AddHouseModalProps> = ({
  open,
  onClose,
  defaultSystemId,
}) => (
  <Modal
    open={open}
    onClose={onClose}
    title="Add House Connection"
    subtitle="Connect a house / unit meter to a block's roof distribution tank."
  >
    {open && <AddHouseForm onClose={onClose} defaultSystemId={defaultSystemId} />}
  </Modal>
);

-- A completed project can be marked "Handover completed" by an admin (Finance > Projects).
ALTER TYPE "ProjectContractStatus" ADD VALUE IF NOT EXISTS 'handover_completed';

import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DynamicFormRenderer } from '@/components/forms/DynamicFormRenderer';
import { DynamicFieldDefinition } from '@/types/dynamicFields';

vi.mock('@/services/firebase/config', () => ({
  functions: {},
  db: {},
  auth: {},
  storage: {},
}));

const sampleFields: DynamicFieldDefinition[] = [
  {
    id: 'f1',
    fieldKey: 'laborCost',
    label: 'Labor Cost',
    fieldType: 'currency',
    required: true,
    reportingPolicy: { reportable: true, filterable: true, groupable: false, exportable: true, sensitivity: 'INTERNAL' },
    currentVersion: 1,
    status: 'ACTIVE',
    isGlobal: true,
    createdAt: '',
    updatedAt: '',
    createdBy: 'system',
  },
  {
    id: 'f2',
    fieldKey: 'materialsCost',
    label: 'Materials Cost',
    fieldType: 'currency',
    required: true,
    reportingPolicy: { reportable: true, filterable: true, groupable: false, exportable: true, sensitivity: 'INTERNAL' },
    currentVersion: 1,
    status: 'ACTIVE',
    isGlobal: true,
    createdAt: '',
    updatedAt: '',
    createdBy: 'system',
  },
  {
    id: 'f3',
    fieldKey: 'totalCost',
    label: 'Total Cost',
    fieldType: 'calculated',
    required: false,
    calculatedConfig: {
      operation: 'ADD',
      sourceFieldKeys: ['laborCost', 'materialsCost'],
      outputType: 'currency',
      decimalPrecision: 2,
      rounding: 'HALF_UP',
      recalculationPolicy: 'REAL_TIME',
    },
    reportingPolicy: { reportable: true, filterable: true, groupable: false, exportable: true, sensitivity: 'INTERNAL' },
    currentVersion: 1,
    status: 'ACTIVE',
    isGlobal: true,
    createdAt: '',
    updatedAt: '',
    createdBy: 'system',
  },
];

describe('DynamicFormRenderer', () => {
  it('renders active dynamic fields and computes real-time calculated fields', () => {
    const onChange = vi.fn();
    render(
      <DynamicFormRenderer
        fieldDefinitions={sampleFields}
        values={{ laborCost: 150, materialsCost: 75 }}
        onChange={onChange}
      />,
    );

    expect(screen.getByLabelText(/Labor Cost/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Materials Cost/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/Total Cost \(Calculated\)/i)).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledWith({ laborCost: 150, materialsCost: 75, totalCost: 225 });
  });
});

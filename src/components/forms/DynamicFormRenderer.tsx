import React, { useEffect, useState } from 'react';
import {
  Autocomplete,
  Box,
  Checkbox,
  FormControlLabel,
  FormGroup,
  MenuItem,
  Radio,
  RadioGroup,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { DynamicFieldDefinition, DynamicFormVersion } from '@/types/dynamicFields';
import { MaskedPhoneField } from '@/components/forms/MaskedPhoneField';
import { EmailField } from '@/components/forms/EmailField';
import { MoneyField } from '@/components/forms/MoneyField';

interface DynamicFormRendererProps {
  formVersion?: DynamicFormVersion | null;
  fieldDefinitions: DynamicFieldDefinition[];
  values: Record<string, unknown>;
  onChange: (nextValues: Record<string, unknown>) => void;
  location?: { building?: string; floor?: string; room?: string; notes?: string };
  onLocationChange?: (loc: { building?: string; floor?: string; room?: string; notes?: string }) => void;
  readOnly?: boolean;
}

export const DynamicFormRenderer: React.FC<DynamicFormRendererProps> = ({
  formVersion,
  fieldDefinitions,
  values,
  onChange,
  location,
  onLocationChange,
  readOnly = false,
}) => {
  const [refOptions, setRefOptions] = useState<Record<string, Record<string, unknown>[]>>({});

  const setFieldVal = (key: string, val: unknown) => {
    onChange({ ...values, [key]: val });
  };

  // Evaluate real-time calculated fields safely without eval()
  useEffect(() => {
    const calcFields = fieldDefinitions.filter(
      (f) => f.fieldType === 'calculated' && f.calculatedConfig?.recalculationPolicy === 'REAL_TIME',
    );
    if (calcFields.length === 0) return;

    let changed = false;
    const next = { ...values };
    for (const cf of calcFields) {
      const cfg = cf.calculatedConfig!;
      const nums = cfg.sourceFieldKeys.map((k) => Number(next[k] ?? 0));
      let res = 0;
      if (cfg.operation === 'ADD' || cfg.operation === 'SUM') res = nums.reduce((a, b) => a + b, 0);
      else if (cfg.operation === 'SUBTRACT') res = nums.slice(1).reduce((a, b) => a - b, nums[0] ?? 0);
      else if (cfg.operation === 'MULTIPLY') res = nums.reduce((a, b) => a * b, 1);
      else if (cfg.operation === 'DIVIDE') res = nums[1] ? nums[0] / nums[1] : 0;
      else if (cfg.operation === 'AVERAGE') res = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;

      const rounded = Number(res.toFixed(cfg.decimalPrecision ?? 2));
      if (next[cf.fieldKey] !== rounded) {
        next[cf.fieldKey] = rounded;
        changed = true;
      }
    }
    if (changed) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, fieldDefinitions]);

  const loadRefSearch = async (field: DynamicFieldDefinition, searchText: string) => {
    if (!field.referenceConfig) return;
    try {
      const colMap: Record<string, string> = {
        departments: 'departments',
        users: 'users',
        teams: 'teams',
        assets: 'assets',
        locations: 'assetLocations',
      };
      const colRef = collection(db, colMap[field.referenceConfig.sourceModule]);
      const q = field.referenceConfig.activeOnly
        ? query(colRef, where('status', '==', 'Active'), limit(40))
        : query(colRef, limit(40));
      const snap = await getDocs(q);
      const term = searchText.trim().toLowerCase();
      const items = snap.docs
        .map((d) => ({ id: d.id, ...d.data() }) as Record<string, unknown>)
        .filter((item) => {
          if (!term) return true;
          const label = String(item.name || item.firstName || item.assetTag || item.id).toLowerCase();
          return label.includes(term);
        })
        .slice(0, 20);
      setRefOptions((prev) => ({ ...prev, [field.fieldKey]: items }));
    } catch {
      // Ignore transient search errors
    }
  };

  const renderField = (field: DynamicFieldDefinition) => {
    const val = values[field.fieldKey] ?? field.defaultValue ?? '';

    switch (field.fieldType) {
      case 'long_text':
        return (
          <TextField
            key={field.id}
            label={field.label}
            placeholder={field.placeholder}
            helperText={field.description}
            required={field.required}
            multiline
            rows={3}
            value={String(val)}
            disabled={readOnly}
            onChange={(e) => setFieldVal(field.fieldKey, e.target.value)}
            fullWidth
          />
        );

      case 'currency':
        return (
          <MoneyField
            key={field.id}
            label={field.label}
            placeholder={field.placeholder}
            helperText={field.description}
            required={field.required}
            value={Number(val || 0)}
            disabled={readOnly}
            onChange={(num) => setFieldVal(field.fieldKey, num)}
            fullWidth
          />
        );

      case 'number':
      case 'decimal':
        return (
          <TextField
            key={field.id}
            label={field.label}
            type="number"
            placeholder={field.placeholder}
            helperText={field.description}
            required={field.required}
            value={val === '' ? '' : Number(val)}
            disabled={readOnly}
            onChange={(e) => setFieldVal(field.fieldKey, e.target.value === '' ? '' : Number(e.target.value))}
            fullWidth
          />
        );

      case 'calculated':
        return (
          <TextField
            key={field.id}
            label={`${field.label} (Calculated)`}
            value={val === '' ? '0' : String(val)}
            helperText={field.description || `Policy: ${field.calculatedConfig?.recalculationPolicy}`}
            InputProps={{ readOnly: true }}
            fullWidth
          />
        );

      case 'dropdown':
        return (
          <TextField
            key={field.id}
            select
            label={field.label}
            helperText={field.description}
            required={field.required}
            value={String(val)}
            disabled={readOnly}
            onChange={(e) => setFieldVal(field.fieldKey, e.target.value)}
            fullWidth
          >
            {(field.options ?? []).map((opt) => (
              <MenuItem key={opt.value} value={opt.value}>
                {opt.label}
              </MenuItem>
            ))}
          </TextField>
        );

      case 'radio':
        return (
          <Box key={field.id}>
            <Typography variant="caption" color="text.secondary">{field.label}</Typography>
            <RadioGroup
              row
              value={String(val)}
              onChange={(e) => setFieldVal(field.fieldKey, e.target.value)}
            >
              {(field.options ?? []).map((opt) => (
                <FormControlLabel key={opt.value} value={opt.value} control={<Radio disabled={readOnly} />} label={opt.label} />
              ))}
            </RadioGroup>
          </Box>
        );

      case 'checkbox':
        return (
          <FormGroup key={field.id}>
            <FormControlLabel
              control={
                <Checkbox
                  checked={Boolean(val)}
                  disabled={readOnly}
                  onChange={(e) => setFieldVal(field.fieldKey, e.target.checked)}
                />
              }
              label={field.label}
            />
          </FormGroup>
        );

      case 'toggle':
        return (
          <FormControlLabel
            key={field.id}
            control={
              <Switch
                checked={Boolean(val)}
                disabled={readOnly}
                onChange={(e) => setFieldVal(field.fieldKey, e.target.checked)}
              />
            }
            label={field.label}
          />
        );

      case 'date':
      case 'time':
      case 'datetime':
        return (
          <TextField
            key={field.id}
            label={field.label}
            type={field.fieldType === 'datetime' ? 'datetime-local' : field.fieldType}
            value={String(val)}
            disabled={readOnly}
            required={field.required}
            InputLabelProps={{ shrink: true }}
            onChange={(e) => setFieldVal(field.fieldKey, e.target.value)}
            fullWidth
          />
        );

      case 'reference':
        return (
          <Autocomplete
            key={field.id}
            options={refOptions[field.fieldKey] ?? []}
            getOptionLabel={(opt) =>
              String(opt[field.referenceConfig?.displayField || 'name'] || opt.firstName || opt.id)
            }
            onOpen={() => loadRefSearch(field, '')}
            onInputChange={(_, inputVal) => loadRefSearch(field, inputVal)}
            onChange={(_, selected) => {
              if (!selected) {
                setFieldVal(field.fieldKey, null);
              } else {
                setFieldVal(field.fieldKey, {
                  id: selected.id,
                  displaySnapshot: String(
                    selected[field.referenceConfig?.displayField || 'name'] || selected.firstName || selected.id,
                  ),
                });
              }
            }}
            disabled={readOnly}
            renderInput={(params) => (
              <TextField
                {...params}
                label={field.label}
                helperText={field.description}
                required={field.required}
              />
            )}
          />
        );

      case 'phone':
        return (
          <MaskedPhoneField
            key={field.id}
            label={field.label}
            placeholder={field.placeholder}
            helperText={field.description}
            required={field.required}
            value={String(val)}
            disabled={readOnly}
            onChange={(formatted) => setFieldVal(field.fieldKey, formatted)}
            fullWidth
          />
        );

      case 'email':
        return (
          <EmailField
            key={field.id}
            label={field.label}
            placeholder={field.placeholder}
            helperText={field.description}
            required={field.required}
            value={String(val)}
            disabled={readOnly}
            onChange={(cleaned) => setFieldVal(field.fieldKey, cleaned)}
            fullWidth
          />
        );

      default:
        return (
          <TextField
            key={field.id}
            label={field.label}
            type={field.fieldType === 'url' ? 'url' : 'text'}
            placeholder={field.placeholder}
            helperText={field.description}
            required={field.required}
            value={String(val)}
            disabled={readOnly}
            onChange={(e) => setFieldVal(field.fieldKey, e.target.value)}
            fullWidth
          />
        );
    }
  };

  const showLocation = formVersion ? formVersion.showLocationSection : true;
  const visibleLocFields = formVersion?.visibleLocationFields ?? ['building', 'floor', 'room', 'notes'];
  const hiddenIds = new Set(formVersion?.hiddenFieldIds ?? []);
  const visibleFields = fieldDefinitions.filter((f) => f.status === 'ACTIVE' && !hiddenIds.has(f.id));

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {visibleFields.length > 0 && (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
          {visibleFields.map((f) => renderField(f))}
        </Box>
      )}

      {showLocation && onLocationChange && (
        <Box sx={{ pt: 1 }}>
          <Typography variant="subtitle2" fontWeight={700} gutterBottom>
            Work Location (Optional)
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' }, gap: 1.5 }}>
            {visibleLocFields.includes('building') && (
              <TextField
                label="Building"
                size="small"
                disabled={readOnly}
                value={location?.building ?? ''}
                onChange={(e) => onLocationChange({ ...location, building: e.target.value })}
              />
            )}
            {visibleLocFields.includes('floor') && (
              <TextField
                label="Floor"
                size="small"
                disabled={readOnly}
                value={location?.floor ?? ''}
                onChange={(e) => onLocationChange({ ...location, floor: e.target.value })}
              />
            )}
            {visibleLocFields.includes('room') && (
              <TextField
                label="Room / Area"
                size="small"
                disabled={readOnly}
                value={location?.room ?? ''}
                onChange={(e) => onLocationChange({ ...location, room: e.target.value })}
              />
            )}
          </Box>
        </Box>
      )}
    </Box>
  );
};

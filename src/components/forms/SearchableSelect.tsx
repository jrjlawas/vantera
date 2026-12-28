import React, { useMemo } from 'react';
import { Autocomplete, Box, TextField, Typography, createFilterOptions } from '@mui/material';

export interface SearchableSelectOption {
  id: string;
  label: string;
  secondary?: string;
}

interface SearchableSelectProps {
  label: string;
  options: SearchableSelectOption[];
  value: string;
  onChange: (id: string) => void;
  required?: boolean;
  disabled?: boolean;
  helperText?: string;
  placeholder?: string;
  size?: 'small' | 'medium';
  fullWidth?: boolean;
  maxVisibleOptions?: number;
}

export const SearchableSelect: React.FC<SearchableSelectProps> = ({
  label,
  options,
  value,
  onChange,
  required,
  disabled,
  helperText,
  placeholder,
  size = 'medium',
  fullWidth = true,
  maxVisibleOptions = 50,
}) => {
  const filterOptions = useMemo(
    () =>
      createFilterOptions<SearchableSelectOption>({
        limit: maxVisibleOptions,
        stringify: (opt) => `${opt.label} ${opt.secondary ?? ''}`,
      }),
    [maxVisibleOptions],
  );

  const selectedOption = useMemo(
    () => options.find((o) => o.id === value) ?? null,
    [options, value],
  );

  return (
    <Autocomplete
      size={size}
      fullWidth={fullWidth}
      disabled={disabled}
      options={options}
      value={selectedOption}
      filterOptions={filterOptions}
      isOptionEqualToValue={(a, b) => a.id === b.id}
      getOptionLabel={(o) => o.label}
      onChange={(_, next) => onChange(next?.id ?? '')}
      noOptionsText="No matching options"
      renderOption={(props, option) => {
        const { key, ...rest } = props;
        return (
          <Box component="li" key={key} {...rest}>
            <Box sx={{ minWidth: 0 }}>
              <Typography variant="body2" fontWeight={600} noWrap>
                {option.label}
              </Typography>
              {option.secondary && (
                <Typography variant="caption" color="text.secondary" noWrap display="block">
                  {option.secondary}
                </Typography>
              )}
            </Box>
          </Box>
        );
      }}
      renderInput={(params) => (
        <TextField
          {...params}
          label={label}
          required={required}
          helperText={helperText}
          placeholder={placeholder ?? `Search ${label.toLowerCase()}...`}
        />
      )}
    />
  );
};

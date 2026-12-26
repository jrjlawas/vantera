import React from 'react';
import { TextField, TextFieldProps } from '@mui/material';
import { useUiStore } from '@/stores/uiStore';
import { formatPhoneInput, getCountryPhoneConfig } from '@/utils/phoneMask';

type MaskedPhoneFieldProps = Omit<TextFieldProps, 'onChange' | 'value'> & {
  value: string;
  onChange: (formattedValue: string) => void;
};

export const MaskedPhoneField: React.FC<MaskedPhoneFieldProps> = ({
  value,
  onChange,
  label = 'Mobile Number',
  placeholder,
  helperText,
  ...rest
}) => {
  const { businessProfile } = useUiStore();
  const country = businessProfile.country || 'US';
  const cfg = getCountryPhoneConfig(country);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const formatted = formatPhoneInput(e.target.value, country);
    onChange(formatted);
  };

  return (
    <TextField
      {...rest}
      type="tel"
      label={label}
      value={value}
      onChange={handleChange}
      placeholder={placeholder || cfg.placeholder}
      helperText={helperText ?? `Format (${cfg.name}): ${cfg.placeholder}`}
    />
  );
};

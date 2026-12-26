import React, { useEffect, useState } from 'react';
import { InputAdornment, TextField, TextFieldProps } from '@mui/material';
import { useUiStore } from '@/stores/uiStore';
import { getCurrencySymbol } from '@/utils/currency';

type MoneyFieldProps = Omit<TextFieldProps, 'onChange' | 'value' | 'type'> & {
  value: number;
  onChange: (amount: number) => void;
};

export const MoneyField: React.FC<MoneyFieldProps> = ({
  value,
  onChange,
  label,
  disabled,
  InputProps,
  ...rest
}) => {
  const { businessProfile } = useUiStore();
  const sym = getCurrencySymbol(businessProfile.currency || 'USD').trim();

  const [focused, setFocused] = useState(false);
  const [text, setText] = useState<string>(() => (value === 0 ? '' : String(value)));

  useEffect(() => {
    if (!focused) {
      setText(value === 0 ? '' : String(value));
    }
  }, [value, focused]);

  const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(true);
    if (text === '0' || value === 0) {
      setText('');
    } else {
      e.target.select();
    }
    rest.onFocus?.(e);
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    setFocused(false);
    const num = Number(text);
    const clean = Number.isFinite(num) && num >= 0 ? num : 0;
    onChange(clean);
    setText(clean === 0 ? '' : String(clean));
    rest.onBlur?.(e);
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    // Allow empty string or valid decimal number while typing
    if (raw === '' || /^\d*\.?\d{0,2}$/.test(raw)) {
      setText(raw);
      const parsed = raw === '' || raw === '.' ? 0 : Number(raw);
      if (Number.isFinite(parsed)) {
        onChange(parsed);
      }
    }
  };

  return (
    <TextField
      {...rest}
      type="text"
      inputMode="decimal"
      label={label}
      placeholder="0.00"
      disabled={disabled}
      value={text}
      onFocus={handleFocus}
      onBlur={handleBlur}
      onChange={handleChange}
      InputProps={{
        startAdornment: <InputAdornment position="start">{sym}</InputAdornment>,
        ...InputProps,
      }}
    />
  );
};

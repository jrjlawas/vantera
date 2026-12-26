import React, { useState } from 'react';
import { TextField, TextFieldProps } from '@mui/material';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function isValidEmailAddress(email: string): boolean {
  return EMAIL_REGEX.test(email.trim());
}

type EmailFieldProps = Omit<TextFieldProps, 'onChange' | 'value' | 'type'> & {
  value: string;
  onChange: (normalizedEmail: string) => void;
};

export const EmailField: React.FC<EmailFieldProps> = ({
  value,
  onChange,
  label = 'Email Address',
  placeholder = 'name@company.com',
  error,
  helperText,
  required,
  ...rest
}) => {
  const [touched, setTouched] = useState(false);

  const trimmed = value.trim();
  const isInvalid = touched && ((required && !trimmed) || (trimmed.length > 0 && !EMAIL_REGEX.test(trimmed)));

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    // Strip spaces immediately as user types
    const cleaned = e.target.value.replace(/\s+/g, '');
    onChange(cleaned);
  };

  return (
    <TextField
      {...rest}
      type="email"
      label={label}
      placeholder={placeholder}
      required={required}
      value={value}
      onChange={handleChange}
      onBlur={() => setTouched(true)}
      error={error ?? isInvalid}
      helperText={
        isInvalid
          ? 'Please enter a valid email address (e.g. name@company.com)'
          : helperText
      }
      inputProps={{
        pattern: '^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$',
        title: 'Enter a valid email address (e.g. name@company.com)',
        ...rest.inputProps,
      }}
    />
  );
};

import React from 'react';
import { Box, Typography } from '@mui/material';
import { useUiStore } from '@/stores/uiStore';

interface BrandLogoProps {
  compact?: boolean;
  lightText?: boolean;
  size?: number;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  compact = false,
  lightText = true,
  size = 34,
}) => {
  const { businessProfile } = useUiStore();
  const name = businessProfile.businessName || 'VANTERA';

  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, minWidth: 0 }}>
      {businessProfile.businessLogo ? (
        <Box
          component="img"
          src={businessProfile.businessLogo}
          alt={name}
          sx={{
            width: size,
            height: size,
            objectFit: 'contain',
            borderRadius: 1,
            flexShrink: 0,
          }}
        />
      ) : (
        <Box
          sx={{
            width: size,
            height: size,
            borderRadius: 1.5,
            background: 'linear-gradient(135deg, #C5A059 0%, #9E7B38 100%)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            flexShrink: 0,
            boxShadow: '0 2px 8px rgba(197, 160, 89, 0.35)',
          }}
        >
          <Typography
            variant="subtitle1"
            sx={{ color: '#0B1629', fontWeight: 800, fontSize: size * 0.5, lineHeight: 1 }}
          >
            V
          </Typography>
        </Box>
      )}
      {!compact && (
        <Box sx={{ minWidth: 0 }}>
          <Typography
            variant="subtitle1"
            noWrap
            sx={{
              fontWeight: 700,
              letterSpacing: '0.06em',
              color: lightText ? '#F8FAFC' : 'text.primary',
              lineHeight: 1.15,
            }}
          >
            {name}
          </Typography>
          <Typography
            variant="caption"
            noWrap
            sx={{
              display: 'block',
              fontSize: '0.65rem',
              letterSpacing: '0.08em',
              color: lightText ? '#C5A059' : 'text.secondary',
              textTransform: 'uppercase',
            }}
          >
            Enterprise Ops
          </Typography>
        </Box>
      )}
    </Box>
  );
};

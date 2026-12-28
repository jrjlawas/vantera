import React from 'react';
import { Backdrop, Box, CircularProgress, Paper, Typography } from '@mui/material';

interface LoadingOverlayProps {
  open: boolean;
  message?: string;
}

export const LoadingOverlay: React.FC<LoadingOverlayProps> = ({
  open,
  message = 'Loading, please wait...',
}) => (
  <Backdrop
    open={open}
    sx={{
      zIndex: (theme) => theme.zIndex.modal + 100,
      color: '#fff',
      backdropFilter: 'blur(2px)',
      backgroundColor: 'rgba(15, 23, 42, 0.45)',
    }}
  >
    <Paper
      elevation={6}
      sx={{
        px: 3.5,
        py: 2.5,
        borderRadius: 2,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: 1.5,
      }}
    >
      <CircularProgress size={32} />
      <Box>
        <Typography variant="body2" fontWeight={700} color="text.primary" align="center">
          {message}
        </Typography>
      </Box>
    </Paper>
  </Backdrop>
);

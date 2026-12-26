import React from 'react';
import { Avatar, Box, Card, CardContent, Chip, Divider, Typography } from '@mui/material';
import { useAuthStore } from '@/stores/authStore';

export const ProfilePage: React.FC = () => {
  const { profile, role } = useAuthStore();

  if (!profile) return null;

  return (
    <Box sx={{ maxWidth: 680, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Typography variant="h5" fontWeight={700}>
        My Profile
      </Typography>
      <Card>
        <CardContent sx={{ p: 3, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
              <Avatar
                src={profile.profilePicture || undefined}
                sx={{ width: 80, height: 80, bgcolor: 'primary.main', fontWeight: 700, fontSize: '1.5rem' }}
              >
                {profile.firstName?.[0]}
                {profile.lastName?.[0]}
              </Avatar>
              <Typography variant="h6" fontWeight={700}>
                {profile.firstName} {profile.middleName ? `${profile.middleName} ` : ''}{profile.lastName}
              </Typography>
            </Box>
            <Chip label={profile.status} color="success" size="small" />
          </Box>
          <Divider />
          <Typography variant="body2"><strong>Username:</strong> {profile.username}</Typography>
          <Typography variant="body2"><strong>Email:</strong> {profile.email}</Typography>
          <Typography variant="body2"><strong>Assigned Role:</strong> {role?.name ?? profile.roleId}</Typography>
          <Typography variant="body2"><strong>UID:</strong> {profile.uid}</Typography>
        </CardContent>
      </Card>
    </Box>
  );
};

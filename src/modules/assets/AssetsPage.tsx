import React, { useState } from 'react';
import {
  Box,
  Button,
  Card,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  TextField,
  Typography,
} from '@mui/material';
import { DataGrid, GridColDef } from '@mui/x-data-grid';
import { Add } from '@mui/icons-material';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { collection, doc, getDocs, limit, orderBy, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from '@/services/firebase/config';
import { Asset } from '@/types/work';
import { useAuthStore } from '@/stores/authStore';

export const AssetsPage: React.FC = () => {
  const queryClient = useQueryClient();
  const { hasPermission } = useAuthStore();
  const canCreate = hasPermission('asset_management', 'assets', 'Create');

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    assetTag: '',
    name: '',
    categoryName: 'IT Equipment',
    status: 'Active' as Asset['status'],
    locationName: '',
    serialNumber: '',
  });

  const { data: assets = [], isLoading } = useQuery({
    queryKey: ['assets'],
    queryFn: async () => {
      const snap = await getDocs(query(collection(db, 'assets'), orderBy('createdAt', 'desc'), limit(100)));
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }) as Asset);
    },
  });

  const handleCreate = async () => {
    if (!form.assetTag.trim() || !form.name.trim()) return;
    const ref = doc(collection(db, 'assets'));
    await setDoc(ref, {
      id: ref.id,
      assetTag: form.assetTag.trim(),
      name: form.name.trim(),
      categoryId: form.categoryName.toLowerCase().replace(/\s+/g, '_'),
      categoryName: form.categoryName,
      status: form.status,
      locationName: form.locationName.trim(),
      serialNumber: form.serialNumber.trim(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    await queryClient.invalidateQueries({ queryKey: ['assets'] });
    setOpen(false);
    setForm({ assetTag: '', name: '', categoryName: 'IT Equipment', status: 'Active', locationName: '', serialNumber: '' });
  };

  const columns: GridColDef<Asset>[] = [
    { field: 'assetTag', headerName: 'Asset Tag', width: 140 },
    { field: 'name', headerName: 'Asset Name', flex: 1, minWidth: 200 },
    { field: 'categoryName', headerName: 'Category', width: 160 },
    { field: 'locationName', headerName: 'Location', width: 160 },
    { field: 'serialNumber', headerName: 'Serial #', width: 150 },
    {
      field: 'status',
      headerName: 'Status',
      width: 140,
      renderCell: (p) => (
        <Chip size="small" label={p.value} color={p.value === 'Active' ? 'success' : 'warning'} />
      ),
    },
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <Box>
          <Typography variant="h5" fontWeight={700}>
            Asset Registry
          </Typography>
          <Typography variant="body2" color="text.secondary">
            Organizational assets integrated with Work Requests, Work Orders, and Reference Fields.
          </Typography>
        </Box>
        {canCreate && (
          <Button variant="contained" startIcon={<Add />} onClick={() => setOpen(true)}>
            Register Asset
          </Button>
        )}
      </Box>

      <Card>
        <DataGrid rows={assets} columns={columns} loading={isLoading} autoHeight pageSizeOptions={[25, 50]} />
      </Card>

      <Dialog open={open} onClose={() => setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>Register New Asset</DialogTitle>
        <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
          <TextField label="Asset Tag (e.g. AST-1001)" value={form.assetTag} onChange={(e) => setForm({ ...form, assetTag: e.target.value })} required />
          <TextField label="Asset Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          <TextField select label="Category" value={form.categoryName} onChange={(e) => setForm({ ...form, categoryName: e.target.value })}>
            <MenuItem value="IT Equipment">IT Equipment</MenuItem>
            <MenuItem value="HVAC & Facilities">HVAC &amp; Facilities</MenuItem>
            <MenuItem value="Vehicles & Fleet">Vehicles &amp; Fleet</MenuItem>
            <MenuItem value="Machinery">Machinery</MenuItem>
          </TextField>
          <TextField label="Location" value={form.locationName} onChange={(e) => setForm({ ...form, locationName: e.target.value })} />
          <TextField label="Serial Number" value={form.serialNumber} onChange={(e) => setForm({ ...form, serialNumber: e.target.value })} />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="contained" onClick={handleCreate}>Register</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

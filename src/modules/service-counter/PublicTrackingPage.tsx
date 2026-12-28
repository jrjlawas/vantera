import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Step,
  StepLabel,
  Stepper,
  Typography,
} from '@mui/material';
import { getPublicTrackingInfo } from '@/services/operations/workService';
import { BrandLogo } from '@/components/common/BrandLogo';

interface PublicTrackingResponse {
  requestNumber: string;
  maskedCustomerName: string;
  serviceRequested: string;
  title: string;
  submissionDate: string | null;
  currentStatus: string;
  workOrderNumber: string | null;
  workOrderStatus: string | null;
  highlightedWorkOrderId?: string | null;
  highlightedWorkOrderNumber?: string | null;
  estimatedCompletion: string | null;
  serviceItems?: {
    id: string;
    title: string;
    categoryName?: string;
    status: string;
    workOrderId?: string | null;
    workOrderNumber?: string | null;
  }[];
  relatedWorkOrders?: {
    id: string;
    workOrderNumber: string;
    title: string;
    categoryName?: string;
    status: string;
  }[];
  timeline: { status: string; publicNote: string; timestamp: string | null }[];
}

export const PublicTrackingPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const [data, setData] = useState<PublicTrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setError('Missing tracking token.');
      setLoading(false);
      return;
    }
    getPublicTrackingInfo(token)
      .then((res) => setData(res as PublicTrackingResponse))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load tracking record.'))
      .finally(() => setLoading(false));
  }, [token]);

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', py: 5, px: 2 }}>
      <Box sx={{ maxWidth: 720, mx: 'auto' }}>
        <Box sx={{ mb: 3, display: 'flex', justifyContent: 'center' }}>
          <BrandLogo lightText={false} size={40} />
        </Box>

        <Card>
          <CardContent sx={{ p: { xs: 3, sm: 4 } }}>
            <Typography variant="overline" color="text.secondary">
              Public Service Request Tracking
            </Typography>

            {loading ? (
              <Box sx={{ py: 6, textAlign: 'center' }}>
                <CircularProgress />
              </Box>
            ) : error ? (
              <Alert severity="error" sx={{ mt: 2 }}>
                {error}
              </Alert>
            ) : (
              data && (
                <>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mt: 1 }}>
                    <Typography variant="h5" fontWeight={700}>
                      {data.requestNumber}
                    </Typography>
                    <Chip label={data.currentStatus} color="primary" />
                  </Box>

                  <Typography variant="body1" sx={{ mt: 1, fontWeight: 500 }}>
                    {data.title}
                  </Typography>

                  <Divider sx={{ my: 2.5 }} />

                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 2 }}>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Requester</Typography>
                      <Typography variant="body2" fontWeight={600}>{data.maskedCustomerName}</Typography>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Service Category</Typography>
                      <Typography variant="body2" fontWeight={600}>{data.serviceRequested}</Typography>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Submitted On</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {data.submissionDate ? new Date(data.submissionDate).toLocaleString() : 'N/A'}
                      </Typography>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Linked Work Order</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {data.workOrderNumber ? `${data.workOrderNumber} (${data.workOrderStatus})` : 'Pending Work Order'}
                      </Typography>
                    </Box>
                  </Box>

                  {data.serviceItems && data.serviceItems.length > 0 && (
                    <>
                      <Divider sx={{ my: 3 }} />
                      <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                        Service Request Items &amp; Current Status ({data.serviceItems.length})
                      </Typography>
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                        {data.serviceItems.map((item, idx) => {
                          const isHighlighted = Boolean(
                            (data.highlightedWorkOrderId && item.workOrderId === data.highlightedWorkOrderId) ||
                              (data.highlightedWorkOrderNumber &&
                                item.workOrderNumber === data.highlightedWorkOrderNumber),
                          );
                          return (
                            <Box
                              key={item.id || idx}
                              sx={{
                                p: 1.5,
                                borderRadius: 1.5,
                                border: isHighlighted ? '2px solid' : '1px solid',
                                borderColor: isHighlighted ? 'primary.main' : 'divider',
                                bgcolor: isHighlighted ? 'action.selected' : 'transparent',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: 1,
                              }}
                            >
                              <Box>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                  <Typography variant="body2" fontWeight={700}>
                                    #{idx + 1}: {item.title}
                                  </Typography>
                                  {isHighlighted && (
                                    <Chip size="small" label="Scanned Work Order" color="primary" />
                                  )}
                                </Box>
                                {item.categoryName && (
                                  <Typography variant="caption" color="text.secondary">
                                    {item.categoryName}
                                    {item.workOrderNumber ? ` • Work Order: ${item.workOrderNumber}` : ''}
                                  </Typography>
                                )}
                              </Box>
                              <Chip size="small" label={item.status} color="primary" variant="outlined" />
                            </Box>
                          );
                        })}
                      </Box>
                    </>
                  )}

                  {data.relatedWorkOrders && data.relatedWorkOrders.length > 0 && (
                    <>
                      <Divider sx={{ my: 3 }} />
                      <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                        Work Orders Under {data.requestNumber} ({data.relatedWorkOrders.length})
                      </Typography>
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                        {data.relatedWorkOrders.map((wo) => {
                          const isHighlighted = Boolean(
                            (data.highlightedWorkOrderId && wo.id === data.highlightedWorkOrderId) ||
                              (data.highlightedWorkOrderNumber &&
                                wo.workOrderNumber === data.highlightedWorkOrderNumber),
                          );
                          return (
                            <Box
                              key={wo.id}
                              sx={{
                                p: 1.5,
                                borderRadius: 1.5,
                                border: isHighlighted ? '2px solid' : '1px solid',
                                borderColor: isHighlighted ? 'primary.main' : 'divider',
                                bgcolor: isHighlighted ? 'action.selected' : 'transparent',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: 1,
                              }}
                            >
                              <Box>
                                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                  <Typography variant="body2" fontWeight={700}>
                                    {wo.workOrderNumber} — {wo.title}
                                  </Typography>
                                  {isHighlighted && (
                                    <Chip size="small" label="Scanned" color="primary" />
                                  )}
                                </Box>
                                {wo.categoryName && (
                                  <Typography variant="caption" color="text.secondary">
                                    {wo.categoryName}
                                  </Typography>
                                )}
                              </Box>
                              <Chip size="small" label={wo.status} color={isHighlighted ? 'primary' : 'default'} variant="outlined" />
                            </Box>
                          );
                        })}
                      </Box>
                    </>
                  )}

                  <Divider sx={{ my: 3 }} />

                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                    Progress Timeline
                  </Typography>
                  <Stepper orientation="vertical" activeStep={data.timeline.length}>
                    {data.timeline.map((step, i) => (
                      <Step key={i} completed>
                        <StepLabel>
                          <Typography variant="body2" fontWeight={600}>{step.status}</Typography>
                          {step.publicNote && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              {step.publicNote}
                            </Typography>
                          )}
                          {step.timestamp && (
                            <Typography variant="caption" color="text.secondary">
                              {new Date(step.timestamp).toLocaleString()}
                            </Typography>
                          )}
                        </StepLabel>
                      </Step>
                    ))}
                  </Stepper>
                </>
              )
            )}
          </CardContent>
        </Card>
      </Box>
    </Box>
  );
};

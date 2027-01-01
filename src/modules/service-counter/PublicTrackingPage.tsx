import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  LinearProgress,
  Typography,
} from '@mui/material';
import { getPublicTrackingInfo } from '@/services/operations/workService';
import { BrandLogo } from '@/components/common/BrandLogo';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney } from '@/utils/currency';

interface PublicServiceItem {
  id: string;
  title: string;
  description?: string;
  categoryName?: string;
  quantity?: number;
  assetNameSnapshot?: string;
  targetCompletionDate?: string;
  status: string;
  statusCategory?: string;
  approvalStatus?: string;
  approvalTag?: string | null;
  progressPercent?: number;
  workOrderId?: string | null;
  workOrderNumber?: string | null;
  logs?: { action: string; actorName: string; note?: string; timestamp: string | null }[];
}

interface PublicPaymentLog {
  action: string;
  paymentStatus: string;
  paymentMethod?: string;
  amountPaid?: number;
  balanceDue?: number;
  actorName?: string;
  note?: string;
  timestamp: string | null;
}

interface PublicTrackingResponse {
  requestNumber: string;
  maskedCustomerName: string;
  serviceRequested: string;
  title: string;
  submissionDate: string | null;
  currentStatus: string;
  paymentStatus?: string;
  totalAmount?: number;
  amountPaid?: number;
  balanceDue?: number;
  approvalStatus?: string;
  approvalTag?: string | null;
  workOrderNumber: string | null;
  workOrderStatus: string | null;
  highlightedWorkOrderId?: string | null;
  highlightedWorkOrderNumber?: string | null;
  estimatedCompletion: string | null;
  serviceItems?: PublicServiceItem[];
  paymentLogs?: PublicPaymentLog[];
  timeline: { status: string; publicNote: string; timestamp: string | null }[];
}

function resolveStatusColor(
  status: string,
  statusCategory?: string,
): 'warning' | 'info' | 'success' | 'error' | 'default' {
  const cat = (statusCategory || '').trim().toLowerCase();
  const st = status.trim().toLowerCase();
  if (cat === 'completed' || st === 'completed' || st === 'verified') return 'success';
  if (cat === 'in progress' || st === 'in progress' || st === 'on hold' || st === 'pending verification' || st === 'reopened') {
    return 'info';
  }
  if (cat === 'closed' || st === 'closed') return 'default';
  if (cat === 'cancelled' || st === 'cancelled' || st === 'canceled' || st === 'rejected') return 'error';
  return 'warning';
}

export const PublicTrackingPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const { businessProfile } = useUiStore();
  const currency = businessProfile.currency || 'USD';
  const [data, setData] = useState<PublicTrackingResponse | null>(null);
  const [selectedItem, setSelectedItem] = useState<PublicServiceItem | null>(null);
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

                  <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' }, gap: 2 }}>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Requester</Typography>
                      <Typography variant="body2" fontWeight={600}>{data.maskedCustomerName}</Typography>
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary" display="block">Payment Status</Typography>
                      <Chip
                        size="small"
                        sx={{ mt: 0.25 }}
                        label={data.paymentStatus || 'Unpaid'}
                        color={
                          data.paymentStatus === 'Paid' || data.paymentStatus === 'Fully Paid'
                            ? 'success'
                            : data.paymentStatus === 'Unpaid' || data.paymentStatus === 'Failed' || data.paymentStatus === 'Cancelled'
                              ? 'error'
                              : 'warning'
                        }
                      />
                    </Box>
                    <Box>
                      <Typography variant="caption" color="text.secondary">Submitted On</Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {data.submissionDate ? new Date(data.submissionDate).toLocaleString() : 'N/A'}
                      </Typography>
                    </Box>
                  </Box>

                  {(() => {
                    const itemsSum = (data.serviceItems ?? []).reduce((s, it) => s + Number((it as { fee?: number }).fee ?? 0), 0);
                    const total = Number(data.totalAmount ?? itemsSum);
                    const isFullyPaid = data.paymentStatus === 'Paid' || data.paymentStatus === 'Fully Paid';
                    const paid = Number(data.amountPaid ?? (isFullyPaid ? total : 0));
                    const outstanding = Number(data.balanceDue ?? Math.max(0, total - paid));
                    return (
                      <Box
                        sx={{
                          mt: 2,
                          p: 1.5,
                          borderRadius: 1.5,
                          bgcolor: 'action.hover',
                          display: 'grid',
                          gridTemplateColumns: { xs: '1fr', sm: 'repeat(3, 1fr)' },
                          gap: 1.5,
                        }}
                      >
                        <Box>
                          <Typography variant="caption" color="text.secondary">Total Price</Typography>
                          <Typography variant="body1" fontWeight={700}>{formatMoney(total, currency)}</Typography>
                        </Box>
                        <Box>
                          <Typography variant="caption" color="text.secondary">
                            {data.paymentStatus === 'Partially Paid' ? 'Partially Paid' : 'Amount Paid'}
                          </Typography>
                          <Typography variant="body1" fontWeight={700} color="success.main">
                            {formatMoney(paid, currency)}
                          </Typography>
                        </Box>
                        <Box>
                          <Typography variant="caption" color="text.secondary">Outstanding Balance</Typography>
                          <Typography
                            variant="body1"
                            fontWeight={700}
                            color={outstanding > 0 ? 'error.main' : 'text.primary'}
                          >
                            {formatMoney(outstanding, currency)}
                          </Typography>
                        </Box>
                      </Box>
                    );
                  })()}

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
                              onClick={() => setSelectedItem(item)}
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
                                cursor: 'pointer',
                                transition: 'background-color 0.15s ease, border-color 0.15s ease',
                                '&:hover': { bgcolor: 'action.hover', borderColor: 'primary.main' },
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
                                  <Typography variant="caption" color="text.secondary" display="block">
                                    {item.categoryName}
                                    {item.workOrderNumber ? ` • Work Order: ${item.workOrderNumber}` : ''}
                                  </Typography>
                                )}
                                <Typography variant="caption" color="primary" sx={{ fontWeight: 600 }}>
                                  Click to view item details &amp; logs
                                </Typography>
                              </Box>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                                {(() => {
                                  const itemApproval = item.approvalStatus || data.approvalStatus || 'Pending';
                                  const itemTag = item.approvalTag ?? (itemApproval === 'Approved' ? data.approvalTag : null);
                                  return (
                                    <>
                                      <Chip
                                        size="small"
                                        label={`Approval: ${itemApproval}`}
                                        color={
                                          itemApproval === 'Approved'
                                            ? 'success'
                                            : itemApproval === 'Rejected'
                                              ? 'error'
                                              : 'warning'
                                        }
                                        variant="outlined"
                                      />
                                      {itemTag && (
                                        <Chip size="small" label={itemTag} color="info" variant="outlined" />
                                      )}
                                    </>
                                  );
                                })()}
                                <Chip
                                  size="small"
                                  icon={
                                    <Box
                                      component="span"
                                      sx={{
                                        width: 8,
                                        height: 8,
                                        borderRadius: '50%',
                                        bgcolor: 'currentColor',
                                        ml: 0.75,
                                      }}
                                    />
                                  }
                                  label={item.statusCategory ? `${item.status} (${item.statusCategory})` : item.status}
                                  color={resolveStatusColor(item.status, item.statusCategory)}
                                  variant="filled"
                                />
                              </Box>
                            </Box>
                          );
                        })}
                      </Box>
                    </>
                  )}

                  <Divider sx={{ my: 3 }} />

                  <Typography variant="subtitle2" fontWeight={700} gutterBottom>
                    Payment Logs ({(data.paymentLogs ?? []).length})
                  </Typography>
                  {(data.paymentLogs ?? []).length === 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      No payment logs recorded yet.
                    </Typography>
                  ) : (
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                      {[...(data.paymentLogs ?? [])]
                        .sort(
                          (a, b) =>
                            (b.timestamp ? new Date(b.timestamp).getTime() : 0) -
                            (a.timestamp ? new Date(a.timestamp).getTime() : 0),
                        )
                        .map((log, i) => (
                        <Box key={i} sx={{ p: 1.5, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                              <Chip
                                size="small"
                                label={log.action}
                                color={
                                  log.paymentStatus === 'Paid' || log.paymentStatus === 'Fully Paid'
                                    ? 'success'
                                    : log.paymentStatus === 'Unpaid'
                                      ? 'error'
                                      : 'warning'
                                }
                                variant="outlined"
                              />
                              {log.paymentMethod && (
                                <Typography variant="caption" color="text.secondary">
                                  {log.paymentMethod}
                                </Typography>
                              )}
                            </Box>
                            <Typography variant="caption" color="text.secondary">
                              {log.timestamp ? new Date(log.timestamp).toLocaleString() : 'Just now'}
                            </Typography>
                          </Box>
                          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 0.75 }}>
                            {typeof log.amountPaid === 'number' && (
                              <Typography variant="body2" fontWeight={600}>
                                Paid: {formatMoney(log.amountPaid, currency)}
                              </Typography>
                            )}
                            {typeof log.balanceDue === 'number' && (
                              <Typography variant="body2" color="text.secondary">
                                Balance: {formatMoney(log.balanceDue, currency)}
                              </Typography>
                            )}
                          </Box>
                          {(log.actorName || log.note) && (
                            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                              {log.actorName ? `By ${log.actorName}` : ''}
                              {log.note ? `${log.actorName ? ' • ' : ''}${log.note}` : ''}
                            </Typography>
                          )}
                        </Box>
                      ))}
                    </Box>
                  )}
                </>
              )
            )}
          </CardContent>
        </Card>
      </Box>

      {/* Item Details & Logs Dialog */}
      <Dialog open={Boolean(selectedItem)} onClose={() => setSelectedItem(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <span>{selectedItem?.title}</span>
          {selectedItem && (
            <Chip
              size="small"
              label={
                selectedItem.statusCategory
                  ? `${selectedItem.status} (${selectedItem.statusCategory})`
                  : selectedItem.status
              }
              color={resolveStatusColor(selectedItem.status, selectedItem.statusCategory)}
            />
          )}
        </DialogTitle>
        {selectedItem && (
          <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
            <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
              {selectedItem.categoryName && (
                <Box>
                  <Typography variant="caption" color="text.secondary">Category</Typography>
                  <Typography variant="body2" fontWeight={600}>{selectedItem.categoryName}</Typography>
                </Box>
              )}
              {selectedItem.workOrderNumber && (
                <Box>
                  <Typography variant="caption" color="text.secondary">Work Order</Typography>
                  <Typography variant="body2" fontWeight={600}>{selectedItem.workOrderNumber}</Typography>
                </Box>
              )}
              {selectedItem.assetNameSnapshot && (
                <Box>
                  <Typography variant="caption" color="text.secondary">Asset / Item</Typography>
                  <Typography variant="body2" fontWeight={600}>{selectedItem.assetNameSnapshot}</Typography>
                </Box>
              )}
              {selectedItem.quantity !== undefined && (
                <Box>
                  <Typography variant="caption" color="text.secondary">Quantity</Typography>
                  <Typography variant="body2" fontWeight={600}>{selectedItem.quantity}</Typography>
                </Box>
              )}
              {selectedItem.targetCompletionDate && (
                <Box>
                  <Typography variant="caption" color="text.secondary">Target / Due Date</Typography>
                  <Typography variant="body2" fontWeight={600}>{selectedItem.targetCompletionDate}</Typography>
                </Box>
              )}
            </Box>

            {selectedItem.description && (
              <Box>
                <Typography variant="caption" color="text.secondary">Description</Typography>
                <Typography variant="body2">{selectedItem.description}</Typography>
              </Box>
            )}

            <Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                <Typography variant="caption" color="text.secondary" fontWeight={700}>
                  Completion Progress
                </Typography>
                <Typography variant="caption" fontWeight={700} color="primary">
                  {selectedItem.progressPercent ?? 0}%
                </Typography>
              </Box>
              <LinearProgress
                variant="determinate"
                value={Math.min(100, Math.max(0, selectedItem.progressPercent ?? 0))}
                sx={{ height: 8, borderRadius: 4 }}
              />
            </Box>

            <Divider />

            <Typography variant="subtitle2" fontWeight={700}>
              Item Activity &amp; Execution Logs ({selectedItem.logs?.length ?? 0})
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 280, overflowY: 'auto' }}>
              {(selectedItem.logs ?? []).map((log, idx) => (
                <Box key={idx} sx={{ p: 1.25, borderRadius: 1.5, border: '1px solid', borderColor: 'divider' }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption" fontWeight={700}>
                      {log.action}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {log.timestamp ? new Date(log.timestamp).toLocaleString() : ''}
                    </Typography>
                  </Box>
                  <Typography variant="caption" color="text.secondary" display="block">
                    By {log.actorName}
                  </Typography>
                  {log.note && (
                    <Typography variant="caption" display="block" sx={{ mt: 0.5 }}>
                      {log.note}
                    </Typography>
                  )}
                </Box>
              ))}
              {(!selectedItem.logs || selectedItem.logs.length === 0) && (
                <Typography variant="caption" color="text.secondary">
                  No activity logs recorded for this item yet.
                </Typography>
              )}
            </Box>
          </DialogContent>
        )}
        <DialogActions>
          <Button onClick={() => setSelectedItem(null)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
};

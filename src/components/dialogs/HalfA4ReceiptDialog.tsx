import React from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Typography,
} from '@mui/material';
import { ContentCut, OpenInNew, Print, ReceiptLong } from '@mui/icons-material';
import { QRCodeSVG } from 'qrcode.react';
import { BrandLogo } from '@/components/common/BrandLogo';
import { useUiStore } from '@/stores/uiStore';
import { formatMoney } from '@/utils/currency';

export interface ReceiptServiceItem {
  title: string;
  categoryName?: string;
  status: string;
  workOrderNumber?: string;
  fee?: number;
}

export interface ReceiptViewData {
  referenceNumber: string;
  workRequestNumber?: string;
  workOrderNumber?: string;
  customerName: string;
  title?: string;
  totalAmount: number;
  amountPaid?: number;
  balanceDue?: number;
  changeAmount?: number;
  paymentMethod: string;
  paymentStatus: string;
  trackingUrl: string;
  serviceItems?: ReceiptServiceItem[];
}

interface HalfA4ReceiptDialogProps {
  receipt: ReceiptViewData | null;
  onClose: () => void;
}

export const HalfA4ReceiptDialog: React.FC<HalfA4ReceiptDialogProps> = ({ receipt, onClose }) => {
  const { businessProfile } = useUiStore();
  const currency = businessProfile.currency || 'USD';

  return (
    <Dialog open={Boolean(receipt)} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <ReceiptLong color="primary" /> Official Receipt (Half-A4 Format)
      </DialogTitle>
      {receipt && (
        <DialogContent sx={{ p: 3, bgcolor: '#F8FAFC' }}>
          <Box
            id="vantera-half-a4-receipt"
            sx={{
              bgcolor: '#FFFFFF',
              color: '#0F172A',
              width: '100%',
              maxWidth: '210mm',
              minHeight: '142mm',
              mx: 'auto',
              p: 3,
              border: '1px solid #E2E8F0',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              '@media print': {
                position: 'fixed',
                top: 0,
                left: 0,
                width: '210mm',
                height: '148.5mm',
                minHeight: '148.5mm',
                m: 0,
                p: '10mm 14mm',
                border: 'none',
                boxShadow: 'none',
                zIndex: 9999,
              },
            }}
          >
            <Box>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'flex-start',
                  pb: 1.5,
                  borderBottom: '2px solid #0F1E36',
                }}
              >
                <Box>
                  <BrandLogo lightText={false} size={34} />
                  {businessProfile.businessDescription && (
                    <Typography variant="caption" sx={{ color: '#475569', display: 'block', mt: 0.5 }}>
                      {businessProfile.businessDescription}
                    </Typography>
                  )}
                </Box>
                <Box sx={{ textAlign: 'right' }}>
                  <Typography variant="subtitle1" fontWeight={800} sx={{ letterSpacing: '0.06em', color: '#0F1E36' }}>
                    OFFICIAL RECEIPT
                  </Typography>
                  <Typography variant="body2" fontWeight={700}>
                    {receipt.referenceNumber}
                  </Typography>
                  <Typography variant="caption" sx={{ color: '#64748B' }}>
                    {new Date().toLocaleString()}
                  </Typography>
                </Box>
              </Box>

              <Box sx={{ display: 'grid', gridTemplateColumns: '1.6fr 1fr', gap: 3, mt: 2 }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '130px 1fr', gap: 0.5 }}>
                    {receipt.workRequestNumber && (
                      <>
                        <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                          Work Request #:
                        </Typography>
                        <Typography variant="body2" fontWeight={700}>
                          {receipt.workRequestNumber}
                        </Typography>
                      </>
                    )}
                    {receipt.workOrderNumber && (
                      <>
                        <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                          Work Order #:
                        </Typography>
                        <Typography variant="body2" fontWeight={700}>
                          {receipt.workOrderNumber}
                        </Typography>
                      </>
                    )}

                    <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                      Customer / Requester:
                    </Typography>
                    <Typography variant="body2" fontWeight={600}>
                      {receipt.customerName}
                    </Typography>

                    {receipt.title && (
                      <>
                        <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                          Summary:
                        </Typography>
                        <Typography variant="body2" noWrap>
                          {receipt.title}
                        </Typography>
                      </>
                    )}

                    <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                      Payment Method:
                    </Typography>
                    <Typography variant="body2">{receipt.paymentMethod}</Typography>

                    <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                      Payment Status:
                    </Typography>
                    <Typography variant="body2" fontWeight={700}>
                      {receipt.paymentStatus}
                    </Typography>
                  </Box>

                  <Divider sx={{ my: 1 }} />

                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Typography variant="subtitle2" fontWeight={700}>
                      Total Amount:
                    </Typography>
                    <Typography variant="h6" fontWeight={800} sx={{ color: '#0F1E36' }}>
                      {formatMoney(receipt.totalAmount, currency)}
                    </Typography>
                  </Box>
                  {(() => {
                    const isFullyPaid =
                      receipt.paymentStatus === 'Paid' || receipt.paymentStatus === 'Fully Paid';
                    const paidAmt = Number(receipt.amountPaid ?? (isFullyPaid ? receipt.totalAmount : 0));
                    const outstandingAmt = Number(
                      receipt.balanceDue ?? Math.max(0, receipt.totalAmount - paidAmt),
                    );
                    return (
                      <>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography variant="caption" sx={{ color: '#475569', fontWeight: 600 }}>
                            {receipt.paymentStatus === 'Partially Paid' ? 'Partially Paid:' : 'Amount Paid:'}
                          </Typography>
                          <Typography variant="body2" fontWeight={700} sx={{ color: '#15803D' }}>
                            {formatMoney(paidAmt, currency)}
                          </Typography>
                        </Box>
                        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Typography variant="caption" sx={{ color: '#475569', fontWeight: 600 }}>
                            Outstanding Balance:
                          </Typography>
                          <Typography
                            variant="body2"
                            fontWeight={700}
                            sx={{ color: outstandingAmt > 0 ? '#B91C1C' : '#0F1E36' }}
                          >
                            {formatMoney(outstandingAmt, currency)}
                          </Typography>
                        </Box>
                      </>
                    );
                  })()}
                  {receipt.changeAmount !== undefined && receipt.changeAmount > 0 && (
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="caption" sx={{ color: '#64748B' }}>
                        Change Returned:
                      </Typography>
                      <Typography variant="body2" fontWeight={600}>
                        {formatMoney(receipt.changeAmount, currency)}
                      </Typography>
                    </Box>
                  )}
                </Box>

                  <Box
                  sx={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    p: 1.5,
                    border: '1px solid #E2E8F0',
                    borderRadius: 1.5,
                  }}
                >
                  <QRCodeSVG value={receipt.trackingUrl} size={112} />
                  <Typography variant="caption" sx={{ mt: 1, fontWeight: 600, color: '#0F1E36', textAlign: 'center' }}>
                    Scan to Track Status
                  </Typography>
                </Box>
              </Box>

              {receipt.serviceItems && receipt.serviceItems.length > 0 && (
                <Box sx={{ mt: 1.75, border: '1px solid #E2E8F0', borderRadius: 1, overflow: 'hidden' }}>
                  <Box sx={{ px: 1.25, py: 0.5, bgcolor: '#F1F5F9', borderBottom: '1px solid #E2E8F0' }}>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: '#0F1E36', fontSize: '0.7rem' }}>
                      SERVICE REQUEST ITEMS &amp; STATUS
                    </Typography>
                  </Box>
                  {receipt.serviceItems.map((item, idx) => (
                    <Box
                      key={idx}
                      sx={{
                        px: 1.25,
                        py: 0.5,
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderBottom: idx < receipt.serviceItems!.length - 1 ? '1px solid #F1F5F9' : 'none',
                      }}
                    >
                      <Typography variant="caption" sx={{ fontWeight: 600, color: '#1E293B' }}>
                        {idx + 1}. {item.title}
                        {item.categoryName ? ` (${item.categoryName})` : ''}
                      </Typography>
                      <Typography variant="caption" sx={{ fontWeight: 700, color: '#0F1E36', whiteSpace: 'nowrap', ml: 1 }}>
                        {item.status}
                        {item.workOrderNumber ? ` • ${item.workOrderNumber}` : ''}
                      </Typography>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>

            <Box sx={{ mt: 2 }}>
              <Typography variant="caption" sx={{ color: '#64748B', display: 'block', mb: 1.5 }}>
                Please retain this receipt for your records. Use the QR code above to track progress online.
              </Typography>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, color: '#64748B' }}>
                <ContentCut sx={{ fontSize: 15 }} />
                <Box sx={{ flex: 1, borderBottom: '1.5px dashed #64748B' }} />
                <Typography variant="caption" sx={{ fontSize: '0.68rem', letterSpacing: '0.08em', textTransform: 'uppercase' }}>
                  Cut Here (Half A4)
                </Typography>
                <Box sx={{ flex: 1, borderBottom: '1.5px dashed #64748B' }} />
              </Box>
            </Box>
          </Box>

          <style>{`
            @media print {
              @page { size: A4 portrait; margin: 0; }
              body * { visibility: hidden !important; }
              #vantera-half-a4-receipt, #vantera-half-a4-receipt * { visibility: visible !important; }
            }
          `}</style>
        </DialogContent>
      )}
      <DialogActions>
        <Button onClick={onClose}>Close</Button>
        {receipt?.trackingUrl && (
          <Button
            variant="outlined"
            startIcon={<OpenInNew />}
            onClick={() => window.open(receipt.trackingUrl, '_blank', 'noopener,noreferrer')}
          >
            Open Tracking Page
          </Button>
        )}
        <Button variant="contained" startIcon={<Print />} onClick={() => window.print()}>
          Print Half-A4 Receipt
        </Button>
      </DialogActions>
    </Dialog>
  );
};

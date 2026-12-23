
import type { BoxLayer } from './box-engine/types';

export interface RateHistoryEntry {
  rate: number;
  date: string; // ISO string when the rate was set
  setBy: string; // Username of who set the rate
}

export interface ProductSpecification {
  dimension: string;
  ply: string;
  weightOfBox: string;
  gsm: string;
  stapleWidth: string;
  stapling: string;
  overlapWidth: string;
  printing: string;
  moisture: string;
  load: string;
  paperType?: string;
  paperShade?: string; // NS
  boxType?: string; // RSC
  paperBf?: string;
  topGsm?: string;
  flute1Gsm?: string;
  middleGsm?: string;
  flute2Gsm?: string;
  bottomGsm?: string;
  liner2Gsm?: string;
  flute3Gsm?: string;
  liner3Gsm?: string;
  flute4Gsm?: string;
  liner4Gsm?: string;
  wastagePercent?: string;
}

export interface ProductPlanningDefaults {
  deckleMm?: number | null;
  /** Reel width (inches) used for every layer when they share one paper. */
  reelInch?: number | null;
  weightKg?: number | null;
  paperPicks?: Record<string, string>;
  split1Pct?: number | null;
}

export interface ProductAccessory {
  id: string; // Unique within the product
  name: string;
  l: string;
  b: string;
  h: string;
  noOfPcs: string;
  ply: string;
  fluteType: string;
  paperType: string;
  paperBf: string;
  paperShade: string;
  boxType: string;
  topGsm: string;
  flute1Gsm: string;
  middleGsm: string;
  flute2Gsm: string;
  bottomGsm: string;
  liner2Gsm: string;
  flute3Gsm: string;
  liner3Gsm: string;
  flute4Gsm: string;
  liner4Gsm: string;
  wastagePercent: string;
}

export interface Product {
  id: string;
  name: string;
  materialCode?: string;
  partyId?: string;
  partyName?: string; 
  partyAddress?: string; // Optional for costing products
  rate?: number;
  rateHistory?: RateHistoryEntry[];
  specification: Partial<ProductSpecification>;
  /** Layer-by-layer construction. Deliberately a sibling of `specification`
   *  rather than a field inside it: several screens render every spec entry
   *  as a text row, and an array of objects in there would show up as
   *  "[object Object]". The flat GSM fields inside `specification` are kept
   *  in sync with these layers, so those screens keep reading correctly. */
  layers?: BoxLayer[];
  accessories?: ProductAccessory[]; // Added to store default accessories
  /** Allowed ± per test parameter for this product's QT reports (mm for
   *  sizes, % for GSM/weight). Missing key = built-in default, null = not
   *  checked automatically. A sibling of `specification` so it never prints
   *  as a spec row. */
  qcTolerances?: Partial<Record<string, number | null>>;
  /** Paper Planning values saved for reuse: deckle, weight and papers typed
   *  once in the planning sheet apply to every later month. */
  planning?: ProductPlanningDefaults;
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string | null;
  lastModifiedAt?: string; // ISO string
  ownership: string;
}

export interface TestResult {
  value: string;
  remark?: string;
  // QC mark for this parameter; Low / High print in Remarks. Reports saved
  // before this existed have none and are treated as Pass.
  result?: 'Pass' | 'Low' | 'High';
}

export type TestResultData = Record<keyof ProductSpecification, TestResult>;

export interface PrintLogEntry {
  date: string;
  by?: string;
  kind?: 'print' | 'pdf';
}

export interface Report {
  id:string;
  serialNumber: string;
  taxInvoiceNumber: string;
  challanNumber: string;
  quantity: string;
  product: Product;
  date: string; // This is the report date, not creation date
  createdAt: string; // ISO string for creation date
  // 'coc' = Certificate of Conformance (specification only, no results).
  // Missing on older reports, which are all test reports.
  kind?: 'test' | 'coc';
  // Row order chosen on the form. Firestore does not keep map key order, so
  // testData alone cannot carry it. Missing on older reports.
  parameterOrder?: string[];
  testData: TestResultData;
  printLog?: PrintLogEntry[];
  createdBy: string;
  lastModifiedBy?: string | null;
  lastModifiedAt?: string | null;
  ownership: string;
}

export interface RawMaterial {
  id: string;
  type: string;
  name: string;
  size: string;
  gsm: string;
  bf: string;
  units: string[];
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string; // ISO string
  ownership: string;
}

export interface PurchaseOrderItem {
  rawMaterialId: string;
  rawMaterialName: string;
  rawMaterialType: string;
  size: string;
  gsm: string;
  bf: string;
  quantity: string;
  unit: string;
}

export interface Amendment {
  date: string; // ISO string
  remarks: string;
  amendedBy: string;
}

export type PurchaseOrderStatus = 'Draft' | 'Ordered' | 'Amended' | 'Shipped' | 'Delivered' | 'Canceled';

export interface PurchaseOrderVersion {
  versionId: string;
  replacedAt: string;
  replacedBy: string;
  data: {
    poNumber: string;
    poDate: string;
    items: PurchaseOrderItem[];
    companyName: string;
    companyAddress: string;
    panNumber?: string;
    status: PurchaseOrderStatus;
    deliveryDate?: string;
    shippedDate?: string;
    remarks?: string;
    amendments?: Amendment[];
  };
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  poDate: string; // ISO string
  createdAt: string; // ISO string
  updatedAt: string; // ISO string
  partyId: string;
  companyName: string;
  companyAddress: string;
  panNumber?: string;
  items: PurchaseOrderItem[];
  amendments?: Amendment[];
  versions?: PurchaseOrderVersion[];
  status: PurchaseOrderStatus;
  isDraft: boolean;
  deliveryDate?: string; // ISO string
  shippedDate?: string; // ISO string
  remarks?: string;
  createdBy: string;
  lastModifiedBy?: string;
  ownership: string; // Added for scope enforcement
}

// --- HR Module Types ---
export type WageBasis = 'Monthly' | 'Hourly';
export type Gender = 'Male' | 'Female' | 'Other';
export type IdentityType = 'Citizenship' | 'Voters Card' | 'License' | 'Passport';
export type EmployeeStatus = 'Working' | 'Long Leave' | 'Resigned' | 'Dismissed';
// Freeform, but 'Production' | 'Admin' / the roles below are offered as quick-pick defaults in the UI.
export type Department = string;
export type Position = string;
export type BloodGroup = 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-';

export interface EmployeeDocument {
    id: string;
    name: string;
    url: string;
    type: string; // MIME type
    category: 'ID Proof' | 'Contract' | 'Education' | 'Other';
    uploadedAt: string;
}

/**
 * One entry in an employee's wage rate history. A revision is appended
 * whenever the master wage (basis, amount or allowance) actually changes,
 * so the record keeps what someone was paid at any point in time rather
 * than only the current figure.
 */
export interface WageRevision {
  effectiveFrom: string; // ISO string - when this rate starts applying
  wageBasis: WageBasis;
  wageAmount: number;
  allowance?: number;
  note?: string;
  recordedBy: string;
  recordedAt: string; // ISO string
}

export interface Employee {
  id: string;
  name: string;
  status: EmployeeStatus;
  department?: Department;
  position?: Position;
  wageBasis: WageBasis;
  wageAmount: number;
  allowance?: number;
  wageHistory?: WageRevision[];
  address?: string;
  gender?: Gender;
  mobileNumber?: string;
  email?: string;
  dateOfBirth?: string; // ISO string
  joiningDate?: string; // ISO string
  identityType?: IdentityType;
  documentNumber?: string;
  referredBy?: string;
  photoURL?: string;
  shiftId?: string; // Assigned HrShift id; falls back to the default shift, then to HrConfig.hours

  // Advanced HR Fields
  bloodGroup?: BloodGroup;
  emergencyContactName?: string;
  emergencyContactNumber?: string;
  qualification?: string;
  documents?: EmployeeDocument[];
  
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string; // ISO string
  ownership: string;
}

export type AttendanceStatus = 'Present' | 'Absent' | 'Public Holiday' | 'Saturday' | 'C/I Miss' | 'C/O Miss' | 'EXTRAOK' | 'Leave';

export interface RawAttendanceRow {
    dateAD?: any; 
    bsDate?: any; 
    employeeName?: any;
    weekday?: any;
    onDuty?: any; 
    offDuty?: any; 
    clockIn?: any; 
    clockOut?: any; 
    status?: any; // Directly from 'Absent' column
    overtimeHours?: any; // Directly from 'Overtime' column
    regularHours?: any; // Directly from 'Regular Hours' column
    remarks?: any;
    
    // Internal properties
    sourceSheet?: string;
    [key: string]: any;
}

export interface RawMachineLog {
    id: string;
    date: string; // AD Date ISO
    dateBS: string; // Full BS string YYYY/MM/DD
    bsYear: number;
    bsMonth: number;
    employeeName: string;
    onDuty: string | null;
    offDuty: string | null;
    clockIn: string | null;
    clockOut: string | null;
    statusFromMachine: string;
    regularHoursFromMachine: number;
    overtimeHoursFromMachine: number;
    remarks: string | null;
    importId: string;
    importedAt: string;
    importedBy: string;
    sourceSheet: string;
    rawPayload: Record<string, any>;
    rowIndex?: number; // Preserves Excel row order
    isManual?: boolean;
    otApproved?: boolean; // Manual "OT Ok" override - pays for time worked outside the assigned shift window, same effect as an imported "EXTRAOK" status
}

export interface AttendanceRecord {
    id: string;
    date: string; // AD Date as ISO string
    dateBS: string;
    bsYear: number;
    bsMonth: number;
    employeeName: string;
    employeeId: string;
    onDuty: string | null;
    offDuty: string | null;
    clockIn: string | null;
    clockOut: string | null;
    status: string;
    grossHours: number;
    overtimeHours: number;
    regularHours: number;
    calculatedAt: string;
    calculatedBy: string;
    remarks: string | null;
    sourceLogId?: string; // Link to the raw machine log
    rowIndex?: number; // Preserves original import order
    weekday?: string; // Day-of-week name, matching the Excel "Weekday" column
    absent?: boolean; // Matches the Excel "Absent" boolean column
    gTime?: number | null; // "G. Time": raw clock-in-to-clock-out span, before break subtraction
    breakHours?: number | null; // "Break": time subtracted for the fixed break window
    gHours?: number | null; // "G. Hours": net worked hours after break, before rounding/rules
}

export interface HrShift {
    id: string;
    name: string;
    onDuty: string; // HH:mm
    offDuty: string; // HH:mm
    breakStart: string; // HH:mm
    breakEnd: string; // HH:mm
    isDefault: boolean;
    createdAt: string;
    createdBy: string;
}

export interface PublicHoliday {
    id: string;
    name: string;
    date: string; // ISO
    isRecurring: boolean;
    createdAt: string;
    createdBy: string;
}

export interface LeaveRequest {
    id: string;
    employeeId: string;
    employeeName: string;
    leaveType: 'Paid' | 'Unpaid';
    startDate: string; // ISO
    endDate: string; // ISO
    totalDays: number;
    reason: string;
    status: 'Pending' | 'Approved' | 'Rejected';
    createdAt: string;
    createdBy: string;
}

export interface HrConfig {
    hours: {
        baseDayHours: number;
        roundStep: number;
        graceMin: number;
        blockMin: number;
        freeLate: number;
        freeLatePeriod: 'WEEKLY' | 'MONTHLY';
        freeEarly: number;
        freeEarlyPeriod: 'WEEKLY' | 'MONTHLY';
        reviewThresh: number;
        breakStart: string;
        breakEnd: string;
    };
    payroll: {
        defaultHourly: number;
        fallbackHourly: number;
        tdsRate: number;
        monthDays: number;
        stdWorkdays: number;
        attendReqPct: number;
        punctHighPct: number;
        punctMidPct: number;
        lateDaysHigh: number;
        lateDaysMid: number;
        otHighHours: number;
        otMidHours: number;
        dowLateHighPct: number;
        dowLateMidPct: number;
    };
    bonus: {
        bonusEligReq: number;
        bonusAbsFactor: number;
    };
}

export interface AnnualBonusSummary {
    id: string; // employeeId (normalized name)
    employeeName: string;
    basis: string;
    monthsWorked: number;
    eligibleMonths: number;
    avgAttendancePct: number;
    avgMonthlySalary: number;
    accruedYTD: number;
    recommendedBonus: number;
    thisPayout: number;
    balanceAfter: number;
    firstPeriod: string;
    lastPeriod: string;
    remarks: string;
}

export interface BonusLedgerEntry {
    id: string; // employeeId_year_month
    runTime: string;
    periodAD: string;
    periodBS: string;
    bsYear: number;
    bsMonth: number;
    employeeId: string;
    employeeName: string;
    basis: string;
    baseAmount: number;
    attendancePct: number;
    isEligible: boolean;
    accrual: number;
    note: string;
}

export interface BehaviorLedgerEntry {
    id: string; // employeeId_year_month
    runTime: string;
    periodBS: string;
    periodAD: string;
    bsYear: number;
    bsMonth: number;
    bsMonthName: string;
    employeeId: string;
    employeeName: string;
    workdays: number;
    onTimeDays: number;
    onTimePct: number;
    lateDays: number;
    earlyDays: number;
    missingPunches: number;
    absentDays: number;
    satWorked: number;
    phWorked: number;
    extraOkHours: number;
    otHours: number;
    source?: 'excel-import' | 'generated'; // Provenance: pulled from the source workbook's own ledger vs computed here from attendance.
}

export interface Payroll {
    id: string; // employeeId_year_month
    bsYear: number;
    bsMonth: number;
    runTime?: string;
    periodAD: string;
    periodBS: string;
    employeeId: string;
    employeeName: string;
    base: string; // e.g. "Monthly 2"
    presentDays: number;
    extraDays: number;
    leaveDays: number;
    regularPay: number; // Mapping "Basic Pay"
    otPay: number;
    allowance: number;
    totalPay: number; // Mapping "Gross"
    tds: number;
    advance: number;
    netPayment: number; // Mapping "Net Pay"
    createdBy: string;
    createdAt: string;
    totalHours?: number; // Internal Use
    otHours?: number;
    regularHours?: number;
    rate?: number;
    absentDays?: number;
    deduction?: number;
    salaryTotal?: number;
    remark?: string;
    bonus?: number;
    ownership: string;
    source?: 'legacy-import' | 'consolidated-ledger-import' | 'recalculated'; // Provenance: historical imports are never overwritten by recalculation.
    sourceSheet?: string;
    roundedNet?: number; // "Rounded Net" column, when the source sheet has one - the actual rupee-rounded payout amount.
}

export interface BehaviorAnalyticsEntry {
    id: string; // employeeId_year_month
    runTime: string;
    periodBS: string;
    periodAD: string;
    bsYear: number;
    bsMonth: number;
    employeeId: string;
    employeeName: string;
    behaviorInsight: string;
    punctualityTrend: string;
    absencePattern: string;
    otImpact: string;
    shiftEndBehavior: string;
    performanceInsight: string;
    bestDayOfWeek: string;
    worstDayOfWeek: string;
    source?: 'excel-import' | 'generated'; // Provenance: pulled from the source workbook's own ledger vs computed here from attendance.
}

export type VehicleStatus = 'Active' | 'In Maintenance' | 'Decommissioned';

export interface Vehicle {
  id: string;
  name: string;
  make: string;
  model: string;
  year: number;
  vin: string;
  status: VehicleStatus;
  driverId?: string;
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string; // ISO string
  ownership: string;
  // Who actually owns this truck and how - distinct from `ownership`, which is
  // the Sijan/Shivam company-scoping flag. A truck can be company-owned or
  // run for a third party who's paid out of its earnings (P&L reporting).
  ownershipType?: 'Own' | 'Third Party' | 'Leased' | 'Retired';
  ownerName?: string; // required reading when ownershipType is 'Third Party' or 'Leased'
  monthlyEmi?: number;
  // Other spellings of this truck number seen in imports (or merged-in
  // duplicates); an import matches these as well as `name`.
  aliases?: string[];
  // Vehicles merged into this one, kept so a mistaken merge can be split.
  mergeHistory?: VehicleMergeEntry[];
}

export interface VehicleMergeEntry {
  vehicle: Omit<Vehicle, 'id'> & { id: string }; // the merged-away vehicle as it was
  records: { path: string; field: string }[]; // records moved from it
  addedAliases: string[]; // spellings this merge added to the kept vehicle
  mergedAt: string;
  mergedBy: string;
}

/** One servicing visit of a vehicle, with when the next one is due. */
export interface VehicleService {
  id: string;
  vehicleId: string;
  serviceDate: string; // ISO string
  serviceKm: number; // odometer reading at this service
  nextServiceKm: number; // odometer reading the next service is due at
  nextServiceDate: string; // ISO string, tentative
  remarks?: string; // major parts changed
  ownership: string; // copied from the vehicle, for company scoping
  createdBy: string;
  createdAt: string;
  lastModifiedBy?: string;
  lastModifiedAt?: string;
}

export interface Driver {
    id: string;
    name: string;
    nickname?: string;
    licenseNumber: string;
    contactNumber: string;
    dateOfBirth: string; // ISO string
    photoURL?: string;
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string; // ISO string
    ownership: string;
}

export type PolicyStatus = 'Active' | 'Renewed' | 'Archived';

export interface PolicyOrMembership {
  id: string;
  documentNumber: string; // internal registry number, e.g. POL-2083-0001; new on every renewal
  type: string;
  provider: string; // e.g., Insurance company or Membership organization
  policyNumber: string; // Policy or Membership ID (the insurer/authority's own number)
  startDate: string; // ISO string
  endDate: string; // ISO string
  cost: number; // Premium or Membership fee
  memberId: string; // Can be vehicleId or driverId
  memberType: 'Vehicle' | 'Driver';
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string; // ISO string
  renewedFromId?: string | null;
  renewedToId?: string | null;   //
  status?: PolicyStatus;
  ownership: string;
}


export const transactionTypes = ['Purchase', 'Sales', 'Payment', 'Receipt'] as const;
export type TransactionType = typeof transactionTypes[number];

export type PartyType = 'Supplier' | 'Customer' | 'Vendor' | 'Tenant' | 'Both';

export type AccountType = 'Cash' | 'Bank';
export type BankAccountType = 'Saving' | 'Current' | 'Over Draft';
export type AccountOwnership = string;

export interface OwnershipCategory {
    name: string;
    modules: string[];
}

export type DealStage = 'Lead' | 'Quoted' | 'Negotiation' | 'Won' | 'Lost';
export type CustomerClassification = 'Prospect' | 'Negotiation' | 'Customer' | 'Past Client';

// --- CRM Types ---

export type FollowUpStatus = 'Pending' | 'Done' | 'Skipped';

export interface FollowUp {
  id: string;
  partyId: string;
  partyName?: string; // denormalized
  dealId?: string; // optional link to a Deal
  action: string; // what to do, e.g. "Call about quotation"
  dueDate: string; // AD ISO, derived from BS input
  dueDateBS: string; // "YYYY/MM/DD" Bikram Sambat
  status: FollowUpStatus;
  completedAt?: string; // ISO
  createdBy: string;
  createdAt: string;
  lastModifiedBy?: string;
  lastModifiedAt?: string;
}

export interface Deal {
  id: string;
  title: string;
  partyId: string;
  partyName?: string;
  value: number;
  stage: DealStage;
  expectedCloseDateBS?: string; // YYYY/MM/DD
  expectedCloseDate?: string; // ISO string
  notes?: string;
  lostReason?: string;
  closedAt?: string; // ISO string
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string;
}

// Real quotation records live on CostReport (cost-report-service.ts /
// costReports collection) - the calculator IS the quotation generator.
// This status type is kept for CostReport.status.
export type QuotationStatus = 'Draft' | 'Sent' | 'Accepted' | 'Rejected' | 'Expired';

export interface Party {
    id: string;
    name: string;
    type: PartyType;
    ownership: AccountOwnership; // Added categorization
    address?: string;
    panNumber?: string;
    photoURL?: string; // Support for tenant/customer photos
    identityType?: string;
    documentNumber?: string;
    issueDate?: string;
    expiryDate?: string;
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string; // ISO string
    // CRM Metadata
    dealStage?: DealStage;
    classification?: CustomerClassification;
    customFields?: Record<string, string>;
    // Other spellings of this name seen in imports; matched like `name`.
    aliases?: string[];
}

export interface Account {
    id: string;
    name: string; // Account holder name or "Cash Account"
    type: AccountType;
    ownership: AccountOwnership; // Mandatory ownership tag
    accountNumber?: string;
    bankName?: string;
    branch?: string;
    bankAccountType?: BankAccountType;
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string;
}

export interface TransactionItem {
    particular: string;
    quantity: number;
    uom?: string;
    rate: number;
}

export type BillingType = 'Cash' | 'Bank' | 'Credit' | string;
export type InvoiceType = 'Taxable' | 'Normal';

export interface Transaction {
    id: string;
    purchaseNumber?: string | null;
    vehicleId?: string | null;
    date: string; // Posting Date (ISO string)
    invoiceNumber?: string | null;
    invoiceDate?: string | null;
    invoiceType: InvoiceType;
    billingType: BillingType;
    chequeNumber?: string | null;
    chequeDate?: string | null;
    dueDate?: string | null;
    partyId?: string | null; // Supplier/Tenant
    accountId?: string | null;
    items: TransactionItem[];
    amount: number; // This will be the grand total
    remarks: string | null;
    tripId?: string | null; // Link to the trip
    expenseId?: string | null; // Link to the source expense
    type: TransactionType;
    category?: string | null; // Category for easier auditing (Maintenance, Renewal, Rent, etc.)
    referenceType?: string | null; // e.g. "Trip Sheet", "Rental Bill", "Voucher"
    referenceId?: string | null; // The ID of the source document
    voucherId?: string | null; // To group payment/receipt transactions
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string | null;
    lastModifiedAt?: string | null;
    ownership: string; // Added for scope enforcement
}

export interface InteractionLog {
    id: string;
    type: 'Call' | 'Email' | 'Meeting' | 'Note' | 'Task' | 'Incident' | 'Feedback';
    subject: string;
    description: string;
    date: string; // ISO
    performer: string; // User name
    contactId?: string;
    partyId?: string;
    createdAt: string;
    taskStatus?: 'Pending' | 'Done';
    taskDueDateBS?: string;
    taskDueDate?: string;
    assignee?: string;
    // Set only when type === 'Incident'
    severity?: 'Low' | 'Medium' | 'High';
    // Set only when type === 'Feedback'
    sentiment?: 'Positive' | 'Neutral' | 'Negative';
}

export interface CRMContact {
    id: string;
    partyId: string; // Parent Company
    name: string;
    designation?: string;
    email?: string;
    phone?: string;
    isPrimary: boolean;
    customFields?: Record<string, string>;
    createdBy: string;
    createdAt: string;
    lastModifiedBy?: string;
}

export interface TripDestination {
    name: string;
    freight: number;
}

export interface FuelEntry {
    partyId: string;
    amount: number;
    liters?: number;
    invoiceNumber?: string;
    invoiceDate?: string; // ISO String
    purchaseTransactionId?: string;
}

export interface ExtraExpense {
    description: string;
    amount: number;
    partyId?: string;
}

export interface Destination {
    id: string;
    name: string;
    standardAdvanceAmount?: number; // Added to store default routes advance
    remarks?: string; // Optional notes about the route
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string; // ISO string
}

export interface ReturnTrip {
    date?: string; // ISO string
    from?: string;
    to?: string;
    clientName?: string;
    freight?: number;
    expenses?: number;
}


export interface Trip {
    id: string;
    tripNumber: string;
    date: string; // ISO string
    vehicleId: string;
    partyId: string;
    odometerStart?: number;
    odometerEnd?: number;
    destinations: TripDestination[];
    truckAdvance?: number;
    transport: number;
    fuelEntries: FuelEntry[];
    extraExpenses: ExtraExpense[];
    returnTrips: ReturnTrip[];
    detentionStartDate?: string; // ISO string
    detentionEndDate?: string; // ISO string
    numberOfParties?: number;
    dropOffChargeRate?: number;
    detentionChargeRate?: number;
    salesTransactionId?: string; // Link to the main sales transaction
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string; // ISO string
    ownership: string;
}


// RBAC Types - Compact Specification
export const modules = [
    'dashboard', 
    'finance', 
    'reports', 
    'purchaseOrders', 
    'crm', 
    'hr', 
    'fleet', 
    'rental', 
    'notes', 
    'settings'
] as const;
export type Module = typeof modules[number];

export const actions = ['view', 'add', 'edit', 'delete', 'all'] as const;
export type Action = typeof actions[number];

export interface ModulePermission {
  actions: Action[];
  ownerships: AccountOwnership[];
}

export type Permissions = {
  [key in Module]?: ModulePermission;
};

export interface User {
  id: string;
  username: string;
  email?: string;
  isApproved?: boolean;
  isAdmin?: boolean;
  password?: string;
  permissions: Permissions;
  passwordLastUpdated?: string; // ISO Date string
}

// Settings Types
export interface UnitOfMeasurement {
    id: string;
    name: string;
    abbreviation: string;
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string; // ISO string
}

export interface AppSetting {
    id: string;
    value: any;
}

export const documentTypes = ['report', 'purchaseOrder', 'sales', 'purchase', 'paymentReceipt', 'tdsVoucher', 'estimateInvoice', 'expense', 'rentalBill', 'chequeVoucher', 'gsmVoucher', 'paymentTracker', 'policy'] as const;
export type DocumentType = typeof documentTypes[number];

export interface NumberingRule {
    prefix: string;
    effectiveFrom: string; // ISO string
    effectiveTo?: string | null; // ISO string
    startingNumber: number;
    status: 'Active' | 'Archived';
}

export interface DocumentPrefixes {
    [key: string]: NumberingRule[];
}

export const getDocumentName = (type: DocumentType): string => {
    switch (type) {
        case 'report':
            return 'Test Report';
        case 'purchaseOrder':
            return 'Purchase Order';
        case 'sales':
            return 'Sales (Trip Sheet)';
        case 'purchase':
            return 'Purchase Voucher';
        case 'paymentReceipt':
            return 'Payment/Receipt Voucher';
        case 'tdsVoucher':
            return 'TDS Voucher';
        case 'estimateInvoice':
            return 'Estimate Invoice';
        case 'expense':
            return 'Expense Voucher';
        case 'rentalBill':
            return 'Rental Bill';
        case 'chequeVoucher':
            return 'Cheque Voucher (PDC)';
        case 'gsmVoucher':
            return 'GSM Verification Report';
        case 'policy':
            return 'Policy / Membership Registration';
        case 'paymentTracker':
            return 'Payment Tracker Entry';
        default:
            return 'Document';
    }
}

export type NoteItemType = 'Todo' | 'Note' | 'Reminder';

export interface NoteItem {
  id: string;
  type: NoteItemType;
  title: string;
  content?: string;
  isCompleted: boolean;
  completedAt?: string | null; // ISO string
  dueDate?: string | null; // ISO string
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string; // ISO string
}

// Finance Types
export type ChequeStatus = 'Due' | 'Paid' | 'Canceled' | 'Partially Paid';

export interface PartialPayment {
  id: string;
  date: string; // ISO string
  amount: number;
  remarks?: string;
}

export interface ChequeSplit {
    id: string;
    chequeDate: Date;
    chequeNumber: string;
    amount: number | '';
    remarks: string;
    interval: number;
    status: ChequeStatus;
    partialPayments?: PartialPayment[];
    cancellationReason?: string;
}

export interface Cheque {
    id: string;
    voucherNo: string;
    paymentDate: string; // ISO string for the overall record date
    invoiceDate?: string; // ISO string
    invoiceNumber?: string;
    partyName: string;
    payeeName: string;
    amount: number; // Total amount
    amountInWords: string;
    accountId?: string;
    splits: {
        id: string;
        chequeDate: string; // ISO string
        chequeNumber: string;
        amount: number;
        remarks: string;
        status: ChequeStatus;
        partialPayments?: PartialPayment[];
        cancellationReason?: string;
    }[];
    createdBy: string;
    createdAt: string; // ISO string
    lastModifiedBy?: string;
    lastModifiedAt?: string;
    ownership: string; // Added for scope enforcement
}


export interface TdsRate {
  value: string;
  label: string;
  description: string;
}

export interface TdsCalculation {
  id: string;
  voucherNo: string;
  date: string; // ISO string
  partyName?: string;
  taxableAmount: number;
  tdsRate: number;
  tdsAmount: number;
  vatAmount: number;
  netPayable: number;
  createdBy: string;
  createdAt: string; // ISO string
  lastModifiedBy?: string;
  lastModifiedAt?: string;
  ownership: string; // Added for scope enforcement
}

export interface EstimateInvoiceItem {
    id: string;
    productName: string;
    quantity: number;
    rate: number;
    gross: number;
}

export interface EstimatedInvoice {
    id: string;
    invoiceNumber: string;
    date: string; // ISO
    partyName: string;
    panNumber?: string;
    items: EstimateInvoiceItem[];
    grossTotal: number;
    vatTotal: number;
    netTotal: number;
    amountInWords: string;
    createdBy: string;
    createdAt: string; // ISO
    ownership: string; // Added for scope enforcement
}

export interface GsmEntry {
    id: string;
    reelNumber: string;
    weight: number;
    length: number;
    width: number;
    unit: 'cm' | 'in' | 'mm';
    gsm: number;
}

export interface GsmReport {
    id: string;
    voucherNo: string;
    date: string; // ISO
    vendorId: string;
    vendorName: string;
    entries: GsmEntry[];
    avgGsm: number;
    createdBy: string;
    createdAt: string;
    lastModifiedBy?: string;
    lastModifiedAt?: string;
    ownership: string;
}

export interface PaymentTrackerEntry {
  id: string;
  voucherNo?: string;
  date: string; // ISO
  type: 'Received' | 'Outflow';
  partyName: string;
  description: string;
  amount: number;
  createdBy: string;
  createdAt: string; // ISO
  lastModifiedBy?: string;
  lastModifiedAt?: string; // ISO
  ownership: string;
}

// CRM Types

export interface Accessory extends ProductAccessory {
  calculated: CalculatedValues;
}


export interface CalculatedValues {
    sheetSizeL: number;
    sheetSizeB: number;
    sheetArea: number;
    totalGsm: number;
    paperWeight: number;
    totalBoxWeight: number;
    paperRate: number;
    paperCost: number;
    transportCost: number;
    // True when the row's paper rate resolved to 0 because no matching
    // global rate (kraft BF rate, or virgin rate) was configured - as
    // opposed to a legitimate 0 the user entered. Surfaced as a warning in
    // the UI, and used to skip syncing a bogus rate back into the product
    // catalog on save.
    rateMissing?: boolean;
}

export interface CostReportItem {
  id: string;
  productId: string;
  l: string;
  b: string;
  h: string;
  noOfPcs: string;
  ply: string;
  fluteType: string;
  paperType: string;
  paperBf: string;
  paperShade: string; // Add this
  boxType: string; // Add this
  topGsm: string;
  flute1Gsm: string;
  middleGsm: string;
  flute2Gsm: string;
  bottomGsm: string;
  liner2Gsm: string;
  flute3Gsm: string;
  liner3Gsm: string;
  flute4Gsm: string;
  liner4Gsm: string;
  wastagePercent: string;
  accessories?: Accessory[];
  calculated: CalculatedValues;

  // --- Layer-based construction (see src/lib/box-engine) ---
  // When absent, the flat GSM fields above plus the single paperType/paperBf
  // are expanded into an equivalent uniform stack, so every record saved
  // before this existed keeps calculating exactly as it did. When present,
  // `layers` is authoritative and every layer may carry its own material -
  // the flat fields are kept written in sync purely so the quotation
  // preview, PDF export and product catalog need no changes.
  layers?: BoxLayer[];
  /** Customer's stated load requirement, kg per box. */
  requiredLoadKg?: string;
  /** Service conditions that derate the lab compression figure. */
  storageDuration?: 'short' | 'medium' | 'long';
  humidity?: 'low' | 'normal' | 'high';
  stacking?: 'aligned' | 'interlocked' | 'overhang';
  /** Measured board ECT in kN/m, when a lab report is available. Turns the
   *  strength estimate into a real calculation. */
  measuredEct?: string;
}

export interface CostReportTerm {
    text: string;
    isSelected: boolean;
}

export interface CostReport {
  id: string;
  reportNumber: string;
  reportDate: string; // ISO string
  partyId: string;
  partyName: string;
  kraftPaperCosts: Record<string, number>;
  virginPaperCost: number;
  conversionCost: number;
  accessoryConversionCost: number;
  /** NPR/kg for papers outside the kraft-by-BF table and the single virgin
   *  rate (Duplex, White Top, ...), keyed by material. Needed now that each
   *  layer of a board can be a different material. */
  otherPaperCosts?: Record<string, number>;
  /** Flute take-up factors this quotation was costed with, keyed by profile.
   *  Snapshotted like the paper rates so revising the factors later never
   *  silently reprices a quotation that was already sent to a customer. */
  fluteTakeUps?: Record<string, number>;
  transportCost: number;
  transportCostType: 'Per Piece' | 'Per Consignment';
  items: Omit<CostReportItem, 'calculated'>[]; // We only store the inputs, not the calculated values
  totalCost: number;
  termsAndConditions?: CostReportTerm[];
  createdBy: string;
  createdAt: string;
  ownership: string;
  status?: QuotationStatus;
  dealId?: string;
  validUntilBS?: string;
  remarks?: string;
}

export interface CostSettingHistoryEntry {
    costType: 'kraftPaperCost' | 'virginPaperCost' | 'conversionCost' | 'accessoryConversionCost' | string; // Allow string for dynamic kraft cost keys
    oldValue: number;
    newValue: number;
    date: string; // ISO
    setBy: string;
}

export interface CostSetting {
    kraftPaperCosts: Record<string, number>;
    virginPaperCost: number;
    conversionCost: number;
    accessoryConversionCost: number; // Added
    otherPaperCosts?: Record<string, number>;
    fluteTakeUps?: Record<string, number>;
    termsAndConditions?: CostReportTerm[];
    history: CostSettingHistoryEntry[];
    createdBy?: string;
    createdAt?: string; // ISO
    lastModifiedBy?: string;
    lastModifiedAt?: string; // ISO
}

export interface PageVisit {
  id: string;
  path: string;
  count: number;
  lastVisited: string; // ISO
}

export interface CompanyProfile {
  nameEn: string;
  nameNp: string;
  address: string;
  phone: string;
  email: string;
  pan: string;
  logoURL?: string;
  lastModifiedBy?: string;
  lastModifiedAt?: string;
  // Payslip-specific fields, matching the VBA "COMPANY DETAILS" section
  // (Rates sheet H/I columns) that drives the Salary Slip template.
  addressLine2?: string;
  headerNote1?: string; // e.g. "PAN: 123456789"
  headerNote2?: string;
  footerNote1?: string; // e.g. "This is a computer-generated payslip."
  footerNote2?: string;
  preparedBy?: string;
  checkedBy?: string;
  authorisedBy?: string;
}

export interface AppBranding {
  appName: string;
  appMotto: string;
  appLogoURL?: string;
}

// Rental Management Types
export interface RentalProperty {
  id: string;
  name: string;
  address: string;
  totalUnits: number;
  createdBy: string;
  createdAt: string;
  lastModifiedBy?: string;
  lastModifiedAt?: string;
  ownership: string;
}

export interface RentalUnit {
  id: string;
  propertyId: string;
  propertyName?: string;
  unitNumber: string;
  floor: string;
  type: string;
  monthlyRent: number;
  status: 'Vacant' | 'Occupied' | 'Under Maintenance';
  tenantId?: string | null;
  tenantName?: string | null;
  outstandingBalance: number;
  createdBy: string;
  createdAt: string;
  lastModifiedBy?: string;
  lastModifiedAt?: string;
  ownership: string;
}

export interface RentalAgreement {
  id: string;
  unitId: string;
  unitNumber?: string;
  propertyId: string;
  propertyName?: string;
  tenantId: string;
  tenantName?: string;
  monthlyRent: number;
  securityDeposit: number;
  billingDate: number;
  lateFee: number;
  startDate: string;
  endDate: string;
  status: 'Pending' | 'Active' | 'Terminated';
  createdBy: string;
  createdAt: string;
  lastModifiedBy?: string;
  lastModifiedAt?: string;
  ownership: string;
}

export interface RentalBill {
  id: string;
  agreementId: string;
  tenantId: string;
  tenantName: string;
  unitId: string;
  unitNumber: string;
  propertyId: string;
  propertyName: string;
  type: string;
  amount: number;
  billingMonth: number;
  billingYear: number;
  dueDate: string;
  status: 'Unpaid' | 'Paid' | 'Partially Paid';
  transactionId?: string;
  remarks?: string;
  createdBy: string;
  createdAt: string;
  ownership: string;
}

// --- Session Tracking ---
export interface SessionRecord {
  id: string; // sessionId
  userId: string;
  username: string;
  deviceId: string;
  deviceName?: string; // Descriptive label for the workstation
  userAgent: string;
  loginAt: string;
  lastActive: string;
  isRevoked: boolean;
  isStale?: boolean; // client-side derived or cleanup-flagged
}


<!-- eslint-disable no-unused-vars -->
<script setup>
import CartService from '@/services/CartService';
import CustomerService from '@/services/CustomerService';
import DocHistoryService from '@/services/DocHistoryService'; // Import the DocHistoryService
import EmployeeService from '@/services/EmployeeService';
import ProductService from '@/services/ProductService';
import { useCartStore } from '@/stores/cartStore';
import ProgressSpinner from 'primevue/progressspinner';
import Tag from 'primevue/tag';
import { computed, onMounted, ref, watch } from 'vue';
// Note: defineProps and defineEmits are compiler macros and don't need to be imported

const cartStore = useCartStore();

// State สำหรับ expand/collapse รายการสินค้าย่อย
const expandedItems = ref(new Set());

const props = defineProps({
    cartItems: {
        type: Array,
        required: true
    },
    userType: {
        type: String,
        default: ''
    },
    userData: {
        type: Object,
        default: () => ({})
    },
    orderData: {
        type: Object,
        default: () => ({
            deliveryMethod: 'pickup',
            employeeCode: '',
            customerCode: '',
            deliveryAddress: '',
            deliveryTelephone: ''
        })
    },
    totals: {
        type: Object,
        required: true
    }
});

const emit = defineEmits(['prev-step', 'process-checkout']);

// Local states
const isCheckingOut = ref(false);
const errorMessage = ref('');
const allConfirmedItems = ref([]); // สินค้าทั้งหมด (เก็บใน memory)
const addressType = ref('current'); // 'current' หรือ 'custom'
const isOrderProcessing = ref(false); // สำหรับแสดง dialog loading ขณะสั่งออเดอร์

// Pagination state สำหรับแสดงรายการสินค้า (แบ่ง page ใน memory)
const currentPage = ref(1);
const pageSize = ref(10);
const isLoadingItems = ref(false);
const isLoadingPrices = ref(false); // สำหรับ lazy load ราคา

// Search state สำหรับค้นหาใน memory
const searchQuery = ref('');
const localSearchInput = ref('');

// Price loading progress
const priceLoadProgress = ref(0); // 0-100%
const priceLoadedCount = ref(0);
const priceTotalCount = ref(0);

// Config สำหรับ batch loading
const BATCH_SIZE = 20;
const PARALLEL_BATCHES = 3;
const MAX_RETRY = 1;

// Computed: สินค้าที่ผ่านการ filter (ค้นหาใน memory)
const filteredItems = computed(() => {
    if (!searchQuery.value.trim()) {
        return allConfirmedItems.value;
    }
    const query = searchQuery.value.toLowerCase().trim();
    return allConfirmedItems.value.filter((item) => {
        const itemCode = (item.item_code || '').toLowerCase();
        const itemName = (item.item_name || '').toLowerCase();
        return itemCode.includes(query) || itemName.includes(query);
    });
});

// Computed: สินค้าหน้าปัจจุบัน (slice จาก filteredItems)
const confirmedItems = computed(() => {
    const start = (currentPage.value - 1) * pageSize.value;
    const end = start + pageSize.value;
    return filteredItems.value.slice(start, end);
});

// Computed: จำนวนหน้าทั้งหมด (จาก filteredItems)
const totalPages = computed(() => {
    return Math.ceil(filteredItems.value.length / pageSize.value) || 1;
});

// Computed: จำนวนสินค้าทั้งหมด
const totalItems = computed(() => {
    return allConfirmedItems.value.length;
});

// Computed: Final summary คำนวณจาก allConfirmedItems (เมื่อโหลดราคาครบ 100% แล้วเท่านั้น)
const finalSummary = computed(() => {
    const items = allConfirmedItems.value;
    const total_items = items.length;
    const total_qty = items.reduce((sum, item) => sum + (parseInt(item.qty) || 0), 0);

    // คำนวณยอดรวมเฉพาะเมื่อโหลดราคาครบ 100% แล้ว
    let total_price = 0;
    if (priceLoadProgress.value === 100 && !isLoadingPrices.value) {
        total_price = items.reduce((sum, item) => {
            const priceConfirm = parseFloat(item.price_confirm);
            const originalPrice = parseFloat(item.price) || 0;
            const qty = parseInt(item.qty) || 0;

            // ถ้าเป็นสินค้าชุด (item_type = 3) ใช้ price_confirm หรือ price
            if (item.item_type === '3' || item.item_type === 3) {
                const price = priceConfirm && priceConfirm > 0 ? priceConfirm : originalPrice;
                return sum + price * qty;
            }

            // ถ้าไม่ใช่สินค้าชุด ใช้ price_confirm โดยตรง (รวมถึง 0)
            const price = !isNaN(priceConfirm) ? priceConfirm : 0;
            return sum + price * qty;
        }, 0);
    }

    return { total_items, total_qty, total_price };
});

const currentAddress = computed(() => {
    return props.userData.address || '';
});
const currentTelephone = computed(() => {
    return props.userData.telephone || '';
});

// เพิ่มตัวแปรสำหรับที่อยู่ที่ระบุเอง
const customAddress = ref('');
const customTelephone = ref('');

// Advance payment data
const advancePayments = ref([]);
const isLoadingAdvancePayments = ref(false);

// Selected advance payments
const selectedAdvancePayments = ref([]);

// ข้อมูลเครดิตลูกค้า
const creditData = ref({
    credit_day: null,
    credit_date: null
});
const isLoadingCreditData = ref(false);

// ข้อมูลวันที่จัดส่ง
const tomorrow = new Date();
tomorrow.setDate(tomorrow.getDate() + 1);
const sendDate = ref(tomorrow);

// คำนวณจำนวนวันจัดส่ง (send_day)
const sendDay = computed(() => {
    if (!sendDate.value) return 0;
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const selected = new Date(sendDate.value);
    selected.setHours(0, 0, 0, 0);
    const diffTime = selected.getTime() - today.getTime();
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? diffDays : 0;
});

// Form data
const formData = ref({
    deliveryMethod: props.orderData.deliveryMethod,
    employeeCode: props.orderData.employeeCode,
    customerCode: props.orderData.customerCode || '',
    deliveryAddress: props.orderData.deliveryAddress || props.userData.address || '',
    deliveryTelephone: props.orderData.deliveryTelephone || props.userData.telephone || '',
    // เพิ่มฟิลด์ใหม่สำหรับ API
    send_type: props.orderData.deliveryMethod === 'delivery' ? '1' : '0',
    address: props.userData.address || '',
    address_name: 'ใช้ที่อยู่ปัจจุบัน',
    remark: props.orderData.remark || ''
});

// เพิ่มตัวแปรเพื่อป้องกันการกดปุ่มซ้ำ
const isSubmitting = ref(false);

// Employee selection
const selectedEmployee = ref(null);
const isSearchingEmployee = ref(false);
const employeeOptions = ref([]);
const selectedEmployeeCode = ref(localStorage.getItem('_empCode') || '');

// Customer selection
const selectedCustomer = ref(null);
const isSearchingCustomer = ref(false);
const customerOptions = ref([]);
const selectedCustomerCode = ref(localStorage.getItem('_userCode') || '');

// Terms and conditions
const termsDialog = ref(false);
const termsAccepted = ref(false);

watch(addressType, () => {
    handleAddressTypeChange();
});

// Update the watch for deliveryMethod to set send_type
watch(
    () => formData.value.deliveryMethod,
    (newValue) => {
        formData.value.send_type = newValue === 'delivery' ? '1' : '0';
    }
);

watch([customAddress, customTelephone], () => {
    if (addressType.value === 'custom') {
        formData.value.deliveryAddress = customAddress.value;
        formData.value.deliveryTelephone = customTelephone.value;
    }
});

// Update remark when advance payments are selected
watch(selectedAdvancePayments, (newValue) => {
    updateRemarkWithAdvancePayments();
});

// Helper: แบ่ง array เป็น chunks
function chunkArray(array, size) {
    const chunks = [];
    for (let i = 0; i < array.length; i += size) {
        chunks.push(array.slice(i, i + size));
    }
    return chunks;
}

// โหลดรายการสินค้าทั้งหมด (ครั้งเดียว) แล้วแบ่ง page ใน memory
const loadAllConfirmedItems = async () => {
    if (!props.userData?.user_code) return;

    try {
        isLoadingItems.value = true;
        allConfirmedItems.value = [];
        currentPage.value = 1;

        // ดึงสินค้าทั้งหมดจาก API (loop pagination)
        let page = 1;
        let hasNext = true;
        const fetchPageSize = 100; // ดึงทีละ 100 รายการ

        while (hasNext) {
            const response = await CartService.getCartOrder(props.userData.user_code, page, fetchPageSize);

            if (response?.data?.success && response.data.data) {
                allConfirmedItems.value = [...allConfirmedItems.value, ...response.data.data];
                hasNext = page * fetchPageSize < response.data.total_count;
                page++;
            } else {
                hasNext = false;
            }
        }

        // โหลดรายการสินค้าย่อยสำหรับสินค้าชุดทั้งหมด
        const setProducts = allConfirmedItems.value.filter((item) => item.item_type === '3');
        for (const item of setProducts) {
            await cartStore.fetchSetItems(item.item_code);
        }

        // ตั้งค่า isLoadingPrices ก่อนปิด isLoadingItems เพื่อไม่ให้แสดง ฿0.00
        if (allConfirmedItems.value.length > 0) {
            isLoadingPrices.value = true;
            priceTotalCount.value = allConfirmedItems.value.length;
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดรายการสินค้า:', error);
    } finally {
        isLoadingItems.value = false;

        // เริ่ม lazy load ราคาแบบ batch (background) หลังจากปิด isLoadingItems
        if (allConfirmedItems.value.length > 0) {
            loadPricesInBatches();
        }
    }
};

// โหลดราคาแบบ batch พร้อม retry
const loadPriceBatch = async (batch, retryCount = 0) => {
    try {
        const priceResponse = await CartService.getCartOrderPrice(props.userData.user_code, batch);

        if (priceResponse?.data?.success && priceResponse.data.data) {
            return priceResponse.data.data;
        }
        return null;
    } catch (error) {
        if (retryCount < MAX_RETRY) {
            console.warn(`Batch price load failed, retrying... (${retryCount + 1}/${MAX_RETRY})`);
            return loadPriceBatch(batch, retryCount + 1);
        }
        console.error('Batch price load failed after retry:', error);
        return null;
    }
};

// โหลดราคาทั้งหมดแบบ batch (parallel)
// สินค้าชุด (item_type === '3') จะใช้ price_confirm ที่มีอยู่แล้ว ไม่ต้องเรียก API
const loadPricesInBatches = async () => {
    if (!props.userData?.user_code || allConfirmedItems.value.length === 0) return;

    try {
        isLoadingPrices.value = true;
        priceLoadProgress.value = 0;
        priceLoadedCount.value = 0;

        // แยกสินค้าปกติ (ต้องเรียก API) กับสินค้าชุด (ใช้ price_confirm เดิม)
        const normalItems = allConfirmedItems.value.filter((item) => item.item_type !== '3');
        const setItems = allConfirmedItems.value.filter((item) => item.item_type === '3');

        // นับจำนวนทั้งหมดที่ต้องโหลด (เฉพาะสินค้าปกติ)
        priceTotalCount.value = normalItems.length;

        const priceMap = new Map();

        // ถ้าไม่มีสินค้าปกติ ให้จบเลย
        if (normalItems.length === 0) {
            priceLoadProgress.value = 100;
            return;
        }

        // แบ่งเฉพาะสินค้าปกติเป็น batches
        const batches = chunkArray(normalItems, BATCH_SIZE);

        // รัน parallel batches
        for (let i = 0; i < batches.length; i += PARALLEL_BATCHES) {
            const currentBatches = batches.slice(i, i + PARALLEL_BATCHES);

            // รัน parallel
            const results = await Promise.all(currentBatches.map((batch) => loadPriceBatch(batch)));

            // รวบรวมผลลัพธ์
            results.forEach((result) => {
                if (result) {
                    result.forEach((p) => {
                        const key = `${p.item_code}-${p.unit_code}`;
                        // แปลงเป็น number ทันทีเพื่อให้คำนวณได้ถูกต้อง
                        const priceValue = parseFloat(p.price_confirm);
                        priceMap.set(key, isNaN(priceValue) ? 0 : priceValue);
                    });
                }
            });

            // อัปเดต progress (นับเฉพาะสินค้าปกติ)
            const processedCount = Math.min((i + PARALLEL_BATCHES) * BATCH_SIZE, normalItems.length);
            priceLoadedCount.value = processedCount;
            priceLoadProgress.value = Math.round((processedCount / priceTotalCount.value) * 100);

            // อัปเดต allConfirmedItems ทันทีเพื่อแสดงราคาที่โหลดได้ (เฉพาะสินค้าปกติ)
            allConfirmedItems.value = allConfirmedItems.value.map((item) => {
                // ถ้าเป็นสินค้าชุด ไม่ต้องอัปเดต ใช้ price_confirm เดิม
                if (item.item_type === '3') {
                    return item;
                }
                const key = `${item.item_code}-${item.unit_code}`;
                const priceConfirm = priceMap.get(key);
                if (priceConfirm !== undefined) {
                    return { ...item, price_confirm: priceConfirm };
                }
                return item;
            });
        }

        priceLoadProgress.value = 100;
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดราคา:', error);
    } finally {
        isLoadingPrices.value = false;
    }
};

// เปลี่ยนหน้า (ใน memory - ไม่ต้อง async)
const changePage = (page) => {
    if (page < 1 || page > totalPages.value || page === currentPage.value) return;
    currentPage.value = page;
};

// ฟังก์ชันค้นหาสินค้าใน memory
const handleSearch = () => {
    searchQuery.value = localSearchInput.value;
    currentPage.value = 1; // รีเซ็ตไปหน้าแรกเมื่อค้นหา
};

// ล้างการค้นหา
const handleClearSearch = () => {
    localSearchInput.value = '';
    searchQuery.value = '';
    currentPage.value = 1;
};

// ค้นหาเมื่อกด Enter
const handleSearchKeydown = (event) => {
    if (event.key === 'Enter') {
        handleSearch();
    }
};

// คำนวณ pagination pages ที่จะแสดง
const paginationPages = computed(() => {
    const pages = [];
    const maxVisible = 5;

    if (totalPages.value <= maxVisible) {
        for (let i = 1; i <= totalPages.value; i++) {
            pages.push(i);
        }
    } else {
        pages.push(1);

        let start = Math.max(2, currentPage.value - 1);
        let end = Math.min(totalPages.value - 1, currentPage.value + 1);

        if (currentPage.value <= 2) {
            end = 4;
        } else if (currentPage.value >= totalPages.value - 1) {
            start = totalPages.value - 3;
        }

        if (start > 2) {
            pages.push('...');
        }

        for (let i = start; i <= end; i++) {
            pages.push(i);
        }

        if (end < totalPages.value - 1) {
            pages.push('...');
        }

        pages.push(totalPages.value);
    }

    return pages;
});

onMounted(async () => {
    try {
        // รีเซ็ต termsAccepted ทุกครั้งที่เข้าหน้านี้ใหม่
        termsAccepted.value = false;

        if (props.userData && props.userData.user_code) {
            // ดึงข้อมูลสินค้าทั้งหมด (final summary คำนวณจาก allConfirmedItems โดยอัตโนมัติ)
            await Promise.all([loadAllConfirmedItems(), loadAdvancePayments(props.userData.user_code), loadCustomerCredit(props.userData.user_code)]);
        }

        customAddress.value = props.userData.address || '';
        customTelephone.value = props.userData.telephone || '';

        // ตั้งค่าเริ่มต้นให้เลือกใช้ที่อยู่ปัจจุบัน (ถ้ามี)
        if (currentAddress.value) {
            addressType.value = 'current';
            handleAddressTypeChange();
        } else {
            addressType.value = 'custom';
        }

        // ดึงข้อมูลพนักงานและลูกค้า
        if (selectedEmployeeCode.value) {
            formData.value.employeeCode = selectedEmployeeCode.value;
        }

        if (selectedCustomerCode.value) {
            formData.value.customerCode = selectedCustomerCode.value;
        }

        await Promise.all([loadInitialEmployees()]);
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดข้อมูล:', error);
    }
});

// โหลดข้อมูลพนักงานเริ่มต้น
const loadInitialEmployees = async () => {
    try {
        isSearchingEmployee.value = true;
        const data = await EmployeeService.getEmployees('', 50);

        if (Array.isArray(data) && data.length > 0) {
            employeeOptions.value = data;

            if (selectedEmployeeCode.value) {
                selectedEmployee.value = data.find((emp) => emp.code === selectedEmployeeCode.value) || null;
            }
        } else {
            employeeOptions.value = [];
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดข้อมูลพนักงาน:', error);
        employeeOptions.value = [];
    } finally {
        isSearchingEmployee.value = false;
    }
};

// ค้นหาพนักงาน
const filterEmployees = async (event) => {
    try {
        isSearchingEmployee.value = true;
        const searchTerm = event.value || '';

        if (searchTerm.trim().length < 2) {
            await loadInitialEmployees();
            return;
        }

        const data = await EmployeeService.getEmployees(searchTerm, 100);

        if (Array.isArray(data) && data.length > 0) {
            employeeOptions.value = data;
        } else {
            employeeOptions.value = [];
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการค้นหาพนักงาน:', error);
        employeeOptions.value = [];
    } finally {
        isSearchingEmployee.value = false;
    }
};

// เมื่อมีการเลือกพนักงาน
const onEmployeeSelect = (employee) => {
    if (employee) {
        formData.value.employeeCode = employee.code;
        localStorage.setItem('_empCode', selectedEmployee.value.code);
        localStorage.setItem('_empData', JSON.stringify(selectedEmployee.value));
    } else {
        formData.value.employeeCode = '';
        localStorage.removeItem('_empCode');
        localStorage.removeItem('_empData');
    }
};

function handleAddressTypeChange() {
    if (addressType.value === 'current') {
        // ใช้ที่อยู่ปัจจุบัน
        formData.value.deliveryAddress = currentAddress.value;
        formData.value.deliveryTelephone = currentTelephone.value;
        formData.value.address = currentAddress.value;
        formData.value.address_name = 'ใช้ที่อยู่ปัจจุบัน';
    } else {
        // ใช้ที่อยู่ที่ระบุเอง
        formData.value.deliveryAddress = customAddress.value;
        formData.value.deliveryTelephone = customTelephone.value;
        formData.value.address = customAddress.value;
        formData.value.address_name = 'ระบุที่อยู่ใหม่';
    }
}

// โหลดข้อมูลลูกค้าเริ่มต้น
const loadInitialCustomers = async () => {
    try {
        isSearchingCustomer.value = true;
        const data = await CustomerService.getCustomers('', 50);

        if (Array.isArray(data) && data.length > 0) {
            customerOptions.value = data;

            if (selectedCustomerCode.value && selectedCustomerCode.value.trim() !== '') {
                const matchedCustomer = data.find((cust) => cust.code === selectedCustomerCode.value);
                if (matchedCustomer) {
                    selectedCustomer.value = matchedCustomer;
                    formData.value.customerCode = matchedCustomer.code;
                } else {
                    await searchCustomerByCode(selectedCustomerCode.value);
                }
            }
        } else {
            customerOptions.value = [];
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดข้อมูลลูกค้า:', error);
        customerOptions.value = [];
    } finally {
        isSearchingCustomer.value = false;
    }
};

// ค้นหาลูกค้าด้วยรหัส
const searchCustomerByCode = async (code) => {
    if (!code) return;

    try {
        isSearchingCustomer.value = true;
        const data = await CustomerService.getCustomers(code, 10);

        if (Array.isArray(data) && data.length > 0) {
            customerOptions.value = data;
            const customer = data.find((cust) => cust.code === code);
            if (customer) {
                selectedCustomer.value = customer;
                formData.value.customerCode = customer.code;
            }
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการค้นหาลูกค้าด้วยรหัส:', error);
    } finally {
        isSearchingCustomer.value = false;
    }
};

// ค้นหาลูกค้า
const filterCustomers = async (event) => {
    try {
        isSearchingCustomer.value = true;
        const searchTerm = event.value || '';

        if (searchTerm.trim().length < 2) {
            await loadInitialCustomers();
            return;
        }

        const data = await CustomerService.getCustomers(searchTerm, 100);

        if (Array.isArray(data) && data.length > 0) {
            customerOptions.value = data;
        } else {
            customerOptions.value = [];
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการค้นหาลูกค้า:', error);
        customerOptions.value = [];
    } finally {
        isSearchingCustomer.value = false;
    }
};

// เมื่อมีการเลือกลูกค้า
const onCustomerSelect = (customer) => {
    if (customer) {
        formData.value.customerCode = customer.code;
        localStorage.setItem('_userCode', customer.code);
        localStorage.setItem('_userData', JSON.stringify(customer));

        formData.value.deliveryAddress = customer.address || '';
        formData.value.deliveryTelephone = customer.telephone || '';
    } else {
        formData.value.customerCode = '';
        localStorage.removeItem('_userCode');
        localStorage.removeItem('_userData');

        formData.value.deliveryAddress = '';
        formData.value.deliveryTelephone = '';
    }
};

// โหลดข้อมูลเงินล่วงหน้า
const loadAdvancePayments = async (custCode) => {
    if (!custCode) return;

    try {
        isLoadingAdvancePayments.value = true;
        const response = await DocHistoryService.getAdvancePayments(custCode);

        if (response && response.data && response.data.data) {
            // Map API response to the format we need
            advancePayments.value = response.data.data.map((item) => ({
                docno: item.doc_no || item.docno,
                balance_amount: item.balance_amount || '0'
            }));
        } else {
            advancePayments.value = [];
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดข้อมูลเงินล่วงหน้า:', error);
        advancePayments.value = [];
    } finally {
        isLoadingAdvancePayments.value = false;
    }
};

// โหลดข้อมูลเครดิตลูกค้า
const loadCustomerCredit = async (custCode) => {
    if (!custCode) return;

    try {
        isLoadingCreditData.value = true;

        const response = await CartService.getCustomerCredit(custCode);

        if (response && response.data && response.data.data) {
            creditData.value = {
                credit_day: response.data.data.credit_day || null,
                credit_date: response.data.data.credit_date || null
            };
        } else {
            creditData.value = {
                credit_day: null,
                credit_date: null
            };
        }
    } catch (error) {
        console.error('เกิดข้อผิดพลาดในการโหลดข้อมูลเครดิต:', error);
        creditData.value = {
            credit_day: null,
            credit_date: null
        };
    } finally {
        isLoadingCreditData.value = false;
    }
};

// Checkout process
async function handleCheckout() {
    // Reset error message
    errorMessage.value = '';

    // เพิ่มการป้องกันการกดซ้ำ
    if (isSubmitting.value) {
        return;
    }

    isSubmitting.value = true;

    // Validate form first - BEFORE showing terms dialog
    let isValid = true;
    let validationMessage = '';

    // Check if customer code is required (for employee users)
    if (props.userType === 'employee' && !formData.value.customerCode?.trim()) {
        isValid = false;
        validationMessage = 'กรุณาเลือกลูกค้า';
    }

    // Check delivery information if delivery method is selected
    if (formData.value.deliveryMethod === 'delivery') {
        if (!formData.value.deliveryAddress?.trim()) {
            isValid = false;
            validationMessage = 'กรุณากรอกที่อยู่สำหรับจัดส่ง';
        } else if (!formData.value.deliveryTelephone?.trim()) {
            isValid = false;
            validationMessage = 'กรุณากรอกเบอร์โทรศัพท์สำหรับติดต่อ';
        }
    }

    // If validation fails, show error message and exit
    if (!isValid) {
        errorMessage.value = validationMessage;
        isSubmitting.value = false; // รีเซ็ตตัวแปร isSubmitting ถ้าไม่ผ่าน validation
        return;
    }

    // Form is valid, now check for terms acceptance
    if (!termsAccepted.value) {
        termsDialog.value = true;
        isSubmitting.value = false; // รีเซ็ตตัวแปร isSubmitting ถ้าต้องแสดง dialog
        return;
    }

    // ถ้าผ่านการ validate และยอมรับเงื่อนไขแล้ว ดำเนินการต่อ
    await proceedCheckout();
}

function confirmTerms() {
    termsAccepted.value = true;
    termsDialog.value = false;
    // แสดง dialog loading และทำการสั่งซื้อต่อทันที
    isSubmitting.value = true; // ตั้งค่าเป็น true เพื่อป้องกันการกดซ้ำ
    isOrderProcessing.value = true; // แสดง dialog loading ทันที

    // หน่วงเวลาเล็กน้อยเพื่อให้ dialog แสดงผลก่อนเริ่มส่งออร์เดอร์
    setTimeout(() => {
        proceedCheckout();
    }, 100);
}

function cancelTerms() {
    termsAccepted.value = false;
    termsDialog.value = false;
    isSubmitting.value = false; // รีเซ็ตตัวแปร isSubmitting เมื่อยกเลิก
}

async function proceedCheckout() {
    try {
        isCheckingOut.value = true;
        isOrderProcessing.value = true; // แสดง dialog loading

        // อัพเดตข้อมูลก่อนส่ง
        // Update telephone based on send_type
        if (formData.value.send_type === '0') {
            // รับที่ร้าน - ใช้เบอร์โทรของผู้ใช้
            formData.value.telephone = props.userData.telephone || '';
        } else {
            // จัดส่ง - ใช้เบอร์โทรจากฟอร์ม
            formData.value.telephone = formData.value.deliveryTelephone;

            // อัพเดต address และ address_name ตามที่ผู้ใช้เลือก
            if (addressType.value === 'current') {
                formData.value.address = currentAddress.value;
                formData.value.address_name = 'ใช้ที่อยู่ปัจจุบัน';
            } else {
                formData.value.address = customAddress.value;
                formData.value.address_name = 'ระบุที่อยู่ใหม่';
            }
        }

        // จัดรูปแบบวันที่เป็น YYYY-MM-DD
        const formatDate = (date) => {
            if (!date) return null;
            const d = new Date(date);
            const year = d.getFullYear();
            const month = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${year}-${month}-${day}`;
        };

        // Make sure all fields for new requirements are explicitly set
        const dataToSend = {
            ...formData.value,
            // Ensure all required fields are explicitly set
            send_type: formData.value.send_type,
            address: formData.value.address,
            address_name: formData.value.address_name,
            telephone: formData.value.telephone,
            // เพิ่มฟิลด์ใหม่สำหรับวันที่จัดส่งและเครดิต
            send_date: formatDate(sendDate.value),
            send_day: sendDay.value,
            credit_day: creditData.value.credit_day,
            credit_date: creditData.value.credit_date,
            // เพิ่มข้อมูลสินค้าพร้อม tax_type, item_type และ sub_item (ใช้ allConfirmedItems ที่โหลดมาทั้งหมด)
            items: allConfirmedItems.value.map((item) => {
                const finalPrice = item.price_confirm !== undefined ? parseFloat(item.price_confirm) : parseFloat(item.price);

                // สร้าง sub_item สำหรับสินค้าชุด (item_type === '3')
                let subItems = [];
                if (item.item_type === '3' && cartStore.setItemsCache[item.item_code]?.length > 0) {
                    subItems = cartStore.setItemsCache[item.item_code].map((setItem) => ({
                        item_code: setItem.item_code,
                        item_name: setItem.item_name,
                        unit_code: setItem.unit_code,
                        qty: parseInt(setItem.qty), // จำนวนต่อ 1 ชุด (ไม่คูณจำนวนสินค้าชุด)
                        price: parseFloat(setItem.price) || 0,
                        sum_amount: parseFloat(setItem.sum_amount) || 0, // ใช้ค่าจากตัวแปรโดยตรง
                        balance_qty: setItem.balance_qty || 0,
                        price_ratio: setItem.price_ratio || 1,
                        barcode: setItem.barcode || '',
                        stand_value: setItem.stand_value || 0,
                        divide_value: setItem.divide_value || 0
                    }));
                }

                return {
                    ...item,
                    price: finalPrice, // ใช้ราคายืนยัน (price_confirm) หรือราคาเดิมถ้าไม่มี
                    tax_type: item.tax_type || '0', // เพิ่ม tax_type สำหรับแต่ละสินค้า
                    item_type: item.item_type || '0', // เพิ่ม item_type
                    sub_item: subItems // เพิ่ม sub_item ([] ถ้าไม่ใช่สินค้าชุด)
                };
            })
        };

        //console.log('Step confirmation sending data:', dataToSend);
        //console.log(
        //     'Items with tax_type and confirmed price:',
        //     dataToSend.items.map((item) => ({
        //         item_code: item.item_code,
        //         tax_type: item.tax_type,
        //         price: item.price, // ตอนนี้จะเป็น price_confirm แล้ว
        //         qty: item.qty,
        //         sum_amount: item.price * item.qty
        //     }))
        // );

        // Process checkout using the parent component's method
        const success = await emit('process-checkout', dataToSend);

        if (!success) {
            isCheckingOut.value = false;
            isSubmitting.value = false; // รีเซ็ตตัวแปรเมื่อไม่สำเร็จ
            isOrderProcessing.value = false; // ปิด dialog loading
            termsAccepted.value = false; // รีเซ็ต terms เพื่อให้แสดง dialog อีกครั้ง
        }
    } catch (error) {
        console.error('Checkout error:', error);
        errorMessage.value = 'เกิดข้อผิดพลาดในการสั่งซื้อ โปรดลองใหม่อีกครั้ง';
        isCheckingOut.value = false;
        isSubmitting.value = false; // รีเซ็ตตัวแปรเมื่อเกิดข้อผิดพลาด
        isOrderProcessing.value = false; // ปิด dialog loading
        termsAccepted.value = false; // รีเซ็ต terms เพื่อให้แสดง dialog อีกครั้ง
    }
}

// Function to update remark with selected advance payments
function updateRemarkWithAdvancePayments() {
    // Get comma-separated list of selected document numbers
    const selectedDocs = selectedAdvancePayments.value.map((payment) => payment.docno).join(',');

    // Store original remark (user entered text without advance payment info)
    if (!formData.value._originalRemark && !formData.value.remark.includes('รับเงินล่วงหน้า:')) {
        formData.value._originalRemark = formData.value.remark;
    } else if (!formData.value._originalRemark) {
        formData.value._originalRemark = '';
    }

    // Update remark based on selection status
    if (selectedDocs) {
        const advanceInfo = `รับเงินล่วงหน้า: ${selectedDocs} (${selectedAdvancePayments.value.map((payment) => `฿${formatNumber(payment.balance_amount)}`).join(', ')})`;

        // Remove any previous advance payment text before adding new one
        let cleanRemark = formData.value._originalRemark || '';
        cleanRemark = cleanRemark.replace(/รับเงินล่วงหน้า:.*(\n|$)/g, '').trim();

        formData.value.remark = advanceInfo + (cleanRemark ? '\n' + cleanRemark : '');
    } else {
        // No selections - restore original remark without advance payment text
        formData.value.remark = formData.value._originalRemark || '';
    }
}

// Update manual remark (when user types directly)
function updateOriginalRemark(event) {
    // Capture user's manual entry, excluding any advance payment text
    const currentText = event.target.value || '';
    const withoutAdvanceText = currentText.replace(/รับเงินล่วงหน้า:.*(\n|$)/g, '').trim();

    formData.value._originalRemark = withoutAdvanceText;

    // Re-apply the advance payment text if there are selections
    if (selectedAdvancePayments.value.length > 0) {
        updateRemarkWithAdvancePayments();
    }
}

// Utility functions
function formatNumber(value) {
    if (value === undefined || value === null) return '0.00';
    const num = parseFloat(value);
    return !isNaN(num)
        ? num.toLocaleString('th-TH', {
              minimumFractionDigits: 2,
              maximumFractionDigits: 2
          })
        : '0.00';
}

// จัดรูปแบบวันที่แสดงผลเป็น dd/MM/yyyy
function formatDisplayDate(dateString) {
    if (!dateString) return '-';
    try {
        const date = new Date(dateString);
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = date.getFullYear();
        return `${day}/${month}/${year}`;
    } catch (error) {
        return dateString;
    }
}

function getProductImage(itemCode) {
    if (!itemCode) {
        return 'https://upload.wikimedia.org/wikipedia/commons/1/14/No_Image_Available.jpg';
    }
    return ProductService.getProductImageUrl(itemCode);
}

function handleImageError(event) {
    event.target.src = 'https://upload.wikimedia.org/wikipedia/commons/1/14/No_Image_Available.jpg';
}

// Helper: ดึงราคาที่ถูกต้อง
// - สินค้าชุด (item_type = 3): ถ้า price_confirm เป็น 0 หรือไม่มี ให้ใช้ price แทน
// - สินค้าอื่น: ใช้ price_confirm โดยตรง (รวมถึง 0 ถ้าดึงจาก API มาแล้ว)
function getItemPrice(item) {
    const priceConfirm = parseFloat(item.price_confirm);
    const originalPrice = parseFloat(item.price) || 0;

    // ถ้าเป็นสินค้าชุด (item_type = 3) ใช้ price_confirm หรือ price
    if (item.item_type === '3' || item.item_type === 3) {
        return priceConfirm && priceConfirm > 0 ? priceConfirm : originalPrice;
    }

    // ถ้าไม่ใช่สินค้าชุด ใช้ price_confirm โดยตรง (รวมถึง 0)
    return !isNaN(priceConfirm) ? priceConfirm : 0;
}

// Helper: เช็คว่าสินค้ามีราคาที่ valid หรือไม่ (สำหรับแสดงผล)
// - สินค้าชุด (item_type = 3): valid ถ้ามี price_confirm หรือ price
// - สินค้าอื่น: valid ถ้ามี price_confirm ถูก set แล้ว (รวมถึง 0)
function hasValidPrice(item) {
    const originalPrice = parseFloat(item.price) || 0;

    // ถ้าเป็นสินค้าชุด (item_type = 3)
    if (item.item_type === '3' || item.item_type === 3) {
        const priceConfirm = parseFloat(item.price_confirm);
        return (priceConfirm && priceConfirm > 0) || originalPrice > 0;
    }

    // ถ้าไม่ใช่สินค้าชุด ต้องมี price_confirm ถูก set แล้ว (รวมถึง 0)
    // เช็คว่า price_confirm ไม่ใช่ undefined/null/empty string
    return item.price_confirm !== undefined && item.price_confirm !== null && item.price_confirm !== '';
}

// Helper: เช็คว่าราคา confirm ต่างจากราคาเดิมหรือไม่ (และ price_confirm > 0)
function hasPriceDiscount(item) {
    const priceConfirm = parseFloat(item.price_confirm);
    const originalPrice = parseFloat(item.price);
    return priceConfirm && priceConfirm > 0 && priceConfirm !== originalPrice;
}

// คำนวณยอดรวมโดยใช้ราคายืนยัน
function calculateConfirmedTotal() {
    return props.cartItems.reduce((total, item) => {
        const confirmedPrice = getConfirmedPrice(item.item_code, item.unit_code);
        const price = confirmedPrice !== null ? confirmedPrice : item.price;
        return total + price * item.qty;
    }, 0);
}

function getConfirmedPrice(itemCode, unitCode) {
    const confirmedItem = allConfirmedItems.value.find((item) => item.item_code === itemCode && item.unit_code === unitCode);
    return confirmedItem ? parseFloat(confirmedItem.price_confirm) : null;
}

// ดึงข้อมูล tax_type ของสินค้า
function getTaxType(itemCode, unitCode) {
    const confirmedItem = allConfirmedItems.value.find((item) => item.item_code === itemCode && item.unit_code === unitCode);
    return confirmedItem ? confirmedItem.tax_type : '0'; // default เป็น '0' = มีภาษี
}

// ฟังก์ชันสำหรับ expand/collapse รายการสินค้าย่อย
function toggleSetItems(itemCode) {
    if (expandedItems.value.has(itemCode)) {
        expandedItems.value.delete(itemCode);
    } else {
        expandedItems.value.add(itemCode);
    }
}

function isExpanded(itemCode) {
    return expandedItems.value.has(itemCode);
}
</script>

<template>
    <div>
        <h2 class="text-xl font-bold mb-4">ยืนยันการสั่งซื้อ</h2>

        <!-- Order summary -->
        <div class="mb-6">
            <h3 class="text-lg font-medium mb-3">สรุปรายการสั่งซื้อ</h3>
            <div class="bg-gray-50 dark:bg-gray-900 p-4 rounded-lg">
                <!-- Loading indicator -->
                <div v-if="isLoadingItems" class="flex justify-center py-8">
                    <ProgressSpinner style="width: 40px; height: 40px" strokeWidth="4" />
                </div>

                <!-- Price Loading Progress Bar -->
                <div v-if="isLoadingPrices && !isLoadingItems" class="mb-4 p-3 bg-orange-50 dark:bg-orange-900/20 rounded-lg border border-orange-200 dark:border-orange-800">
                    <div class="flex items-center justify-between mb-2">
                        <div class="flex items-center gap-2">
                            <ProgressSpinner style="width: 16px; height: 16px" strokeWidth="4" />
                            <span class="text-orange-600 dark:text-orange-400 font-medium text-sm">กำลังโหลดราคาและส่วนลด...</span>
                        </div>
                        <span class="text-orange-600 dark:text-orange-400 text-sm font-semibold">{{ priceLoadProgress }}%</span>
                    </div>
                    <div class="w-full bg-orange-200 dark:bg-orange-800 rounded-full h-2">
                        <div class="bg-orange-500 h-2 rounded-full transition-all duration-300" :style="{ width: priceLoadProgress + '%' }"></div>
                    </div>
                    <div class="text-xs text-orange-500 dark:text-orange-400 mt-1 text-right">{{ priceLoadedCount }}/{{ priceTotalCount }} รายการ</div>
                </div>

                <!-- Search Box -->
                <div v-if="!isLoadingItems && allConfirmedItems.length > 0" class="mb-4">
                    <div class="flex items-center gap-2">
                        <div class="relative flex-grow">
                            <i class="pi pi-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"></i>
                            <input
                                type="text"
                                v-model="localSearchInput"
                                placeholder="ค้นหารหัสหรือชื่อสินค้า..."
                                class="w-full pl-10 pr-10 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 dark:bg-gray-700 dark:text-white text-sm"
                                @keydown="handleSearchKeydown"
                            />
                            <button v-if="localSearchInput" @click="handleClearSearch" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                                <i class="pi pi-times"></i>
                            </button>
                        </div>
                        <Button icon="pi pi-search" size="small" @click="handleSearch" />
                    </div>
                    <!-- Search result info -->
                    <div v-if="searchQuery" class="mt-2 p-2 bg-blue-50 dark:bg-blue-900/20 rounded-lg flex items-center justify-between">
                        <span class="text-sm text-blue-700 dark:text-blue-300">
                            <i class="pi pi-filter mr-2"></i>
                            ผลการค้นหา "{{ searchQuery }}" พบ {{ filteredItems.length }} รายการ
                        </span>
                        <Button label="ล้าง" icon="pi pi-times" text size="small" @click="handleClearSearch" />
                    </div>
                </div>

                <!-- No search results -->
                <div v-if="!isLoadingItems && searchQuery && filteredItems.length === 0" class="flex flex-col items-center justify-center py-8 text-center">
                    <i class="pi pi-search text-4xl text-gray-300 dark:text-gray-600 mb-3"></i>
                    <h3 class="text-lg font-medium mb-2">ไม่พบสินค้าที่ค้นหา</h3>
                    <p class="text-gray-500 dark:text-gray-400 mb-3">ลองค้นหาด้วยคำค้นอื่น</p>
                    <Button label="ล้างการค้นหา" icon="pi pi-times" outlined size="small" @click="handleClearSearch" />
                </div>

                <!-- Items list -->
                <template v-if="!isLoadingItems && confirmedItems.length > 0">
                    <div v-for="(item, index) in confirmedItems" :key="item.guid_code || `${item.item_code}-${item.unit_code}`">
                        <div :class="['flex items-center gap-3', index !== confirmedItems.length - 1 ? 'border-b border-gray-200 dark:border-gray-700 pb-3 mb-3' : '']">
                            <!-- Thumbnail -->
                            <div class="w-12 h-12 overflow-hidden rounded-md border border-gray-200 dark:border-gray-700">
                                <img :src="getProductImage(item.item_code)" :alt="item.item_name" class="w-full h-full object-contain" @error="handleImageError" />
                            </div>

                            <!-- Details -->
                            <div class="flex-grow">
                                <div class="flex items-center gap-2 flex-wrap mb-1">
                                    <div class="font-medium">{{ item.item_name }}</div>
                                    <Tag v-if="item.item_type === '3'" value="ชุด" severity="info" class="text-xs" />
                                    <Button
                                        v-if="item.item_type === '3' && cartStore.setItemsCache[item.item_code]?.length > 0"
                                        :icon="isExpanded(item.item_code) ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
                                        text
                                        rounded
                                        size="small"
                                        @click="toggleSetItems(item.item_code)"
                                        class="p-1"
                                    />
                                </div>
                                <div class="text-sm text-gray-500">{{ item.item_code }} - {{ item.unit_code }}</div>
                            </div>

                            <!-- Qty & Price (ใช้ price_confirm โดยตรง) - รองรับ progressive load -->
                            <div class="text-right min-w-28">
                                <!-- ยังไม่มี price_confirm และกำลังโหลด หรือราคายังไม่พร้อม -->
                                <template v-if="isLoadingPrices && !item.price_confirm">
                                    <div class="flex items-center justify-end gap-2">
                                        <ProgressSpinner style="width: 16px; height: 16px" strokeWidth="4" />
                                        <span class="text-orange-500 text-sm font-medium animate-pulse">รอ...</span>
                                    </div>
                                    <div class="text-sm text-gray-400">{{ item.qty }} x <span class="inline-block w-12 h-3 bg-gray-200 dark:bg-gray-700 rounded animate-pulse"></span></div>
                                </template>
                                <!-- ไม่มีราคา valid (item_type != 3 และ price_confirm = 0) -->
                                <template v-else-if="!hasValidPrice(item)">
                                    <div class="font-medium text-orange-500">รอยืนยันราคา</div>
                                    <div class="text-sm text-gray-500">{{ item.qty }} {{ item.unit_code }}</div>
                                </template>
                                <!-- มี price_confirm แล้ว (หรือโหลดเสร็จแล้ว) -->
                                <template v-else>
                                    <div class="font-medium">
                                        <template v-if="hasPriceDiscount(item)">
                                            <div class="font-medium text-green-600">฿{{ formatNumber(getItemPrice(item) * item.qty) }}</div>
                                            <div class="text-sm line-through text-gray-500">฿{{ formatNumber(item.price * item.qty) }}</div>
                                        </template>
                                        <template v-else>
                                            <div class="font-medium">฿{{ formatNumber(getItemPrice(item) * item.qty) }}</div>
                                        </template>
                                    </div>
                                    <div class="text-sm text-gray-500">
                                        <template v-if="hasPriceDiscount(item)">
                                            {{ item.qty }} x
                                            <span class="text-green-600">฿{{ formatNumber(getItemPrice(item)) }}</span>
                                            <span class="line-through">฿{{ formatNumber(item.price) }}</span>
                                        </template>
                                        <template v-else> {{ item.qty }} x ฿{{ formatNumber(getItemPrice(item)) }} </template>
                                    </div>
                                </template>
                            </div>
                        </div>

                        <!-- รายการสินค้าย่อย (expandable) -->
                        <div v-if="item.item_type === '3' && isExpanded(item.item_code)" class="ml-8 mt-2 space-y-2 border-l-2 border-primary-200 pl-4 mb-3">
                            <div v-for="setItem in cartStore.setItemsCache[item.item_code]" :key="setItem.item_code" class="flex items-center gap-2 text-sm bg-blue-50 dark:bg-blue-900/20 p-2 rounded">
                                <!-- รูปภาพเล็ก -->
                                <div class="w-8 h-8 flex-shrink-0">
                                    <img :src="setItem.image" :alt="setItem.item_name" class="w-full h-full object-contain rounded" @error="handleImageError" />
                                </div>

                                <!-- รายละเอียด -->
                                <div class="flex-grow min-w-0">
                                    <div class="font-bold truncate">{{ setItem.item_name }}</div>
                                    <div class="text-gray-500">{{ setItem.item_code }}</div>
                                </div>

                                <!-- จำนวน -->
                                <div class="text-gray-600 flex-shrink-0">
                                    {{ parseInt(setItem.qty) * parseInt(item.qty) }} {{ setItem.unit_code }}
                                    <span class="text-gray-400">({{ setItem.qty }} x {{ item.qty }})</span>
                                </div>
                            </div>
                        </div>
                    </div>

                    <!-- Pagination -->
                    <div v-if="totalPages > 1" class="flex justify-center items-center gap-1 mt-4 pt-3 border-t border-gray-200 dark:border-gray-700">
                        <!-- First page -->
                        <Button icon="pi pi-angle-double-left" text rounded size="small" :disabled="currentPage === 1 || isLoadingItems" @click="changePage(1)" class="w-8 h-8" />
                        <!-- Previous page -->
                        <Button icon="pi pi-angle-left" text rounded size="small" :disabled="currentPage === 1 || isLoadingItems" @click="changePage(currentPage - 1)" class="w-8 h-8" />

                        <!-- Page numbers -->
                        <template v-for="page in paginationPages" :key="page">
                            <span v-if="page === '...'" class="px-2 text-gray-400">...</span>
                            <Button v-else :label="String(page)" :text="page !== currentPage" :severity="page === currentPage ? 'primary' : 'secondary'" rounded size="small" :disabled="isLoadingItems" @click="changePage(page)" class="w-8 h-8" />
                        </template>

                        <!-- Next page -->
                        <Button icon="pi pi-angle-right" text rounded size="small" :disabled="currentPage === totalPages || isLoadingItems" @click="changePage(currentPage + 1)" class="w-8 h-8" />
                        <!-- Last page -->
                        <Button icon="pi pi-angle-double-right" text rounded size="small" :disabled="currentPage === totalPages || isLoadingItems" @click="changePage(totalPages)" class="w-8 h-8" />

                        <!-- Page info -->
                        <span class="ml-2 text-sm text-gray-500">
                            หน้า {{ currentPage }}/{{ totalPages }}
                            <span v-if="searchQuery">(กรอง {{ filteredItems.length }}/{{ allConfirmedItems.length }})</span>
                        </span>
                    </div>
                </template>

                <!-- Totals (คำนวณจาก allConfirmedItems - ยอดรวมทั้งหมดไม่เปลี่ยนตามการค้นหา) -->
                <div class="mt-4 pt-3 border-t border-gray-200 dark:border-gray-700">
                    <div class="flex justify-between items-center mb-1">
                        <span class="text-gray-600 dark:text-gray-400">จำนวนสินค้า:</span>
                        <span v-if="isLoadingItems"><ProgressSpinner style="width: 16px; height: 16px" strokeWidth="4" /></span>
                        <span v-else>
                            {{ finalSummary.total_items }} รายการ ({{ finalSummary.total_qty }} ชิ้น)
                            <span v-if="searchQuery" class="text-blue-500 text-sm">(กำลังแสดง {{ filteredItems.length }} รายการ)</span>
                        </span>
                    </div>
                    <div class="flex justify-between items-center text-lg font-bold">
                        <span>ยอดรวมทั้งสิ้น:</span>
                        <span v-if="isLoadingItems || isLoadingPrices" class="flex items-center gap-2">
                            <ProgressSpinner style="width: 20px; height: 20px" strokeWidth="4" />
                            <span class="text-sm text-orange-500 font-normal">กำลังคำนวณ...</span>
                        </span>
                        <span v-else class="text-primary">฿{{ formatNumber(finalSummary.total_price) }}</span>
                    </div>
                </div>
            </div>
        </div>

        <!-- Customer/Employee information -->
        <div class="mb-6">
            <h3 class="text-lg font-medium mb-3">ข้อมูลการสั่งซื้อ</h3>

            <!-- Customer form -->
            <div v-if="userType === 'customer'" class="bg-gray-50 dark:bg-gray-900 p-4 rounded-lg">
                <!-- Delivery method selection -->
                <div class="mb-4">
                    <label class="block font-medium mb-2">วิธีการรับสินค้า</label>
                    <div class="flex gap-2">
                        <div
                            :class="['flex items-center p-3 border rounded-lg cursor-pointer flex-1', formData.deliveryMethod === 'pickup' ? 'border-primary-500 bg-primary-50 dark:bg-primary-900' : 'border-gray-200 dark:border-gray-700']"
                            @click="formData.deliveryMethod = 'pickup'"
                        >
                            <i class="pi pi-shopping-bag mr-2 text-primary-500"></i>
                            <span>รับที่ร้าน</span>
                        </div>
                        <div
                            :class="['flex items-center p-3 border rounded-lg cursor-pointer flex-1', formData.deliveryMethod === 'delivery' ? 'border-primary-500 bg-primary-50 dark:bg-primary-900' : 'border-gray-200 dark:border-gray-700']"
                            @click="formData.deliveryMethod = 'delivery'"
                        >
                            <i class="pi pi-truck mr-2 text-primary-500"></i>
                            <span>จัดส่ง</span>
                        </div>
                    </div>
                </div>

                <!-- Employee code เปลี่ยนเป็นแบบ Select -->
                <div class="mb-4">
                    <label for="employee-code" class="block font-medium mb-2">รหัสพนักงานที่ดูแล (ถ้ามี)</label>
                    <div v-if="isSearchingEmployee && employeeOptions.length === 0" class="flex justify-center py-2">
                        <ProgressSpinner style="width: 30px; height: 30px" strokeWidth="4" />
                    </div>
                    <Select
                        v-model="selectedEmployee"
                        :options="employeeOptions"
                        optionLabel="name"
                        placeholder="เลือกพนักงาน"
                        class="w-full"
                        :loading="isSearchingEmployee"
                        filter
                        @filter="filterEmployees"
                        filterPlaceholder="พิมพ์ชื่อหรือรหัสพนักงาน"
                        :virtualScrollerOptions="{ itemSize: 48, lazy: true, delay: 250 }"
                        :showClear="true"
                        @change="onEmployeeSelect($event.value)"
                    >
                        <template #value="slotProps">
                            <div v-if="slotProps.value" class="flex items-center">
                                <i class="pi pi-user mr-2 text-primary"></i>
                                <div>
                                    {{ slotProps.value.code ? slotProps.value.code : '' }}
                                    {{ slotProps.value.name ? slotProps.value.name : '' }}
                                </div>
                            </div>
                            <span v-else>
                                {{ slotProps.placeholder }}
                            </span>
                        </template>
                        <template #option="slotProps">
                            <div class="flex flex-column w-full" v-if="slotProps && slotProps.option">
                                <div class="font-bold">{{ slotProps.option.code }}</div>
                                <div>{{ slotProps.option.name }}</div>
                            </div>
                        </template>
                    </Select>
                    <small class="text-color-secondary">พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา หรือเลือกจากรายการ</small>
                </div>

                <!-- ข้อมูลการจัดส่งและเครดิต -->
                <div class="mb-4">
                    <label class="block font-medium mb-2">ข้อมูลการจัดส่งและเครดิต</label>
                    <div class="bg-gray-100 dark:bg-gray-800 p-4 rounded-lg space-y-3">
                        <!-- วันที่จัดส่ง -->
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label for="send-date" class="block text-sm font-medium mb-1">วันที่จัดส่ง</label>
                                <DatePicker id="send-date" v-model="sendDate" dateFormat="dd/mm/yy" :minDate="tomorrow" class="w-full" placeholder="เลือกวันที่จัดส่ง" />
                            </div>
                            <div>
                                <label class="block text-sm font-medium mb-1">จำนวนวันจัดส่ง</label>
                                <InputText :value="sendDay + ' วัน'" readonly class="w-full" />
                            </div>
                        </div>

                        <!-- ข้อมูลเครดิต -->
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label class="block text-sm font-medium mb-1">วันเครดิต</label>
                                <div v-if="isLoadingCreditData" class="flex justify-center py-2">
                                    <ProgressSpinner style="width: 20px; height: 20px" strokeWidth="4" />
                                </div>
                                <InputText v-else :value="creditData.credit_day ? creditData.credit_day + ' วัน' : '-'" readonly class="w-full" />
                            </div>
                            <div>
                                <label class="block text-sm font-medium mb-1">วันที่เครดิต</label>
                                <div v-if="isLoadingCreditData" class="flex justify-center py-2">
                                    <ProgressSpinner style="width: 20px; height: 20px" strokeWidth="4" />
                                </div>
                                <InputText v-else :value="formatDisplayDate(creditData.credit_date)" readonly class="w-full" />
                            </div>
                        </div>
                    </div>
                </div>

                <!-- แทนที่ส่วนของ Delivery information ทั้งหมด -->
                <!-- Delivery information (shown when delivery is selected) -->
                <div v-if="formData.deliveryMethod === 'delivery'">
                    <div class="mb-4">
                        <label class="block font-medium mb-2">เลือกที่อยู่จัดส่ง</label>
                        <div class="flex flex-col gap-3">
                            <!-- ตัวเลือกใช้ที่อยู่ปัจจุบัน (แสดงเฉพาะเมื่อมีที่อยู่) -->
                            <div
                                v-if="currentAddress"
                                :class="['flex items-start p-3 border rounded-lg cursor-pointer', addressType === 'current' ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30' : 'border-gray-200 dark:border-gray-700']"
                                @click="addressType = 'current'"
                            >
                                <RadioButton v-model="addressType" value="current" :binary="false" class="mt-1 mr-2" />
                                <div class="flex-1">
                                    <div class="font-medium mb-1">ใช้ที่อยู่ปัจจุบัน</div>
                                    <div class="text-gray-600 dark:text-gray-400 mb-1 whitespace-pre-line">
                                        {{ currentAddress }}
                                    </div>
                                    <div class="text-gray-600 dark:text-gray-400">เบอร์โทรศัพท์: {{ currentTelephone || 'ไม่ระบุ' }}</div>
                                </div>
                            </div>

                            <!-- ตัวเลือกระบุที่อยู่เอง -->
                            <div
                                :class="['flex items-start p-3 border rounded-lg cursor-pointer', addressType === 'custom' ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/30' : 'border-gray-200 dark:border-gray-700']"
                                @click="addressType = 'custom'"
                            >
                                <RadioButton v-model="addressType" value="custom" :binary="false" class="mt-1 mr-2" />
                                <div class="flex-1">
                                    <div class="font-medium mb-2">ระบุที่อยู่ใหม่</div>

                                    <div class="mb-3">
                                        <label for="custom-address" class="block text-sm mb-1">ที่อยู่จัดส่ง <span class="text-red-500">*</span></label>
                                        <Textarea id="custom-address" v-model="customAddress" rows="3" class="w-full" placeholder="กรอกที่อยู่จัดส่ง" :disabled="addressType !== 'custom'" />
                                    </div>

                                    <div>
                                        <label for="custom-phone" class="block text-sm mb-1">เบอร์โทรศัพท์ <span class="text-red-500">*</span></label>
                                        <InputText id="custom-phone" v-model="customTelephone" class="w-full" placeholder="กรอกเบอร์โทรศัพท์" :disabled="addressType !== 'custom'" />
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Advance Payment Selection -->
                <div class="mb-4 mt-4">
                    <label for="advance-payment" class="block font-medium mb-2">รับเงินล่วงหน้า</label>
                    <div v-if="isLoadingAdvancePayments" class="flex justify-center py-2">
                        <ProgressSpinner style="width: 30px; height: 30px" strokeWidth="4" />
                    </div>
                    <MultiSelect
                        id="advance-payment"
                        v-model="selectedAdvancePayments"
                        :options="advancePayments"
                        optionLabel="docno"
                        placeholder="เลือกเอกสารเงินล่วงหน้า"
                        class="w-full"
                        display="chip"
                        :disabled="isLoadingAdvancePayments || advancePayments.length === 0"
                    >
                        <template #option="slotProps">
                            <div class="flex align-items-center">
                                <div>{{ slotProps.option.docno }} - ฿{{ formatNumber(slotProps.option.balance_amount) }}</div>
                            </div>
                        </template>
                        <template #chip="slotProps">
                            <div>{{ slotProps.value.docno }} (฿{{ formatNumber(slotProps.value.balance_amount) }})</div>
                        </template>
                    </MultiSelect>
                    <small v-if="advancePayments.length === 0 && !isLoadingAdvancePayments" class="text-gray-500 dark:text-gray-400">ไม่พบรายการเงินล่วงหน้า</small>
                    <small v-else class="text-gray-500 dark:text-gray-400">เลือกเอกสารเงินล่วงหน้าที่ต้องการใช้</small>
                </div>

                <div class="mb-4 mt-4">
                    <label for="order-remark" class="block font-medium mb-2">หมายเหตุ</label>
                    <Textarea id="order-remark" v-model="formData.remark" rows="2" class="w-full" placeholder="ระบุหมายเหตุหรือข้อความอื่นๆ เช่น ช่วงเวลาที่สะดวกให้จัดส่ง คำแนะนำสำหรับพนักงานจัดส่ง" @input="updateOriginalRemark" />
                    <small class="text-gray-500 dark:text-gray-400">เช่น เวลาที่สะดวกให้จัดส่ง, คำแนะนำพิเศษ ฯลฯ</small>
                </div>
            </div>

            <!-- Employee form -->
            <div v-else-if="userType === 'employee'" class="bg-gray-50 dark:bg-gray-900 p-4 rounded-lg">
                <!-- Delivery method selection -->
                <div class="mb-4">
                    <label class="block font-medium mb-2">วิธีการรับสินค้า</label>
                    <div class="flex gap-2">
                        <div
                            :class="['flex items-center p-3 border rounded-lg cursor-pointer flex-1', formData.deliveryMethod === 'pickup' ? 'border-primary-500 bg-primary-50 dark:bg-primary-900' : 'border-gray-200 dark:border-gray-700']"
                            @click="formData.deliveryMethod = 'pickup'"
                        >
                            <i class="pi pi-shopping-bag mr-2 text-primary-500"></i>
                            <span>รับที่ร้าน</span>
                        </div>
                        <div
                            :class="['flex items-center p-3 border rounded-lg cursor-pointer flex-1', formData.deliveryMethod === 'delivery' ? 'border-primary-500 bg-primary-50 dark:bg-primary-900' : 'border-gray-200 dark:border-gray-700']"
                            @click="formData.deliveryMethod = 'delivery'"
                        >
                            <i class="pi pi-truck mr-2 text-primary-500"></i>
                            <span>จัดส่ง</span>
                        </div>
                    </div>
                </div>
                <div class="mb-4">
                    <label for="customer-code" class="block font-medium mb-2">รหัสลูกค้า <span class="text-red-500">*</span></label>
                    <div v-if="isSearchingCustomer && customerOptions.length === 0" class="flex justify-center py-2">
                        <ProgressSpinner style="width: 30px; height: 30px" strokeWidth="4" />
                    </div>
                    <Message severity="info" icon="pi pi-user">{{ selectedCustomerCode }}</Message>
                </div>

                <!-- ข้อมูลการจัดส่งและเครดิต -->
                <div class="mb-4">
                    <label class="block font-medium mb-2">ข้อมูลการจัดส่งและเครดิต</label>
                    <div class="bg-gray-100 dark:bg-gray-800 p-4 rounded-lg space-y-3">
                        <!-- วันที่จัดส่ง -->
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label for="send-date-emp" class="block text-sm font-medium mb-1">วันที่จัดส่ง</label>
                                <DatePicker id="send-date-emp" v-model="sendDate" dateFormat="dd/mm/yy" :minDate="tomorrow" class="w-full" placeholder="เลือกวันที่จัดส่ง" />
                            </div>
                            <div>
                                <label class="block text-sm font-medium mb-1">จำนวนวันจัดส่ง</label>
                                <InputText :value="sendDay + ' วัน'" readonly class="w-full" />
                            </div>
                        </div>

                        <!-- ข้อมูลเครดิต -->
                        <div class="grid grid-cols-2 gap-3">
                            <div>
                                <label class="block text-sm font-medium mb-1">วันเครดิต</label>
                                <div v-if="isLoadingCreditData" class="flex justify-center py-2">
                                    <ProgressSpinner style="width: 20px; height: 20px" strokeWidth="4" />
                                </div>
                                <InputText v-else :value="creditData.credit_day ? creditData.credit_day + ' วัน' : '-'" readonly class="w-full" />
                            </div>
                            <div>
                                <label class="block text-sm font-medium mb-1">วันที่เครดิต</label>
                                <div v-if="isLoadingCreditData" class="flex justify-center py-2">
                                    <ProgressSpinner style="width: 20px; height: 20px" strokeWidth="4" />
                                </div>
                                <InputText v-else :value="formatDisplayDate(creditData.credit_date)" readonly class="w-full" />
                            </div>
                        </div>
                    </div>
                </div>

                <!-- <Select
                        v-model="selectedCustomer"
                        :options="customerOptions"
                        optionLabel="name"
                        placeholder="เลือกลูกค้า"
                        class="w-full"
                        :loading="isSearchingCustomer"
                        filter
                        @filter="filterCustomers"
                        filterPlaceholder="พิมพ์ชื่อหรือรหัสลูกค้า"
                        :virtualScrollerOptions="{ itemSize: 48, lazy: true, delay: 250 }"
                        :showClear="true"
                        @change="onCustomerSelect($event.value)"
                    >
                        <template #value="slotProps">
                            <div v-if="slotProps.value" class="flex items-center">
                                <i class="pi pi-user mr-2 text-primary"></i>
                                <div>{{ slotProps.value.code ? slotProps.value.code : '' }} {{ slotProps.value.name ? slotProps.value.name : '' }}</div>
                            </div>
                            <span v-else>
                                {{ slotProps.placeholder }}
                            </span>
                        </template>
                        <template #option="slotProps">
                            <div class="flex flex-column w-full" v-if="slotProps && slotProps.option">
                                <div class="font-bold">{{ slotProps.option.code }}</div>
                                <div>{{ slotProps.option.name }}</div>
                            </div>
                        </template>
                    </Select>
                    <small class="text-color-secondary">พิมพ์อย่างน้อย 2 ตัวอักษรเพื่อค้นหา หรือเลือกจากรายการ</small> -->

                <!-- Delivery information (shown when delivery is selected) -->
                <div v-if="formData.deliveryMethod === 'delivery'">
                    <div class="mb-4">
                        <label for="delivery-address" class="block font-medium mb-2">ที่อยู่จัดส่ง <span class="text-red-500">*</span></label>
                        <Textarea id="delivery-address" v-model="formData.deliveryAddress" rows="3" class="w-full" placeholder="กรอกที่อยู่จัดส่ง" />
                    </div>

                    <div class="mb-4">
                        <label for="delivery-phone" class="block font-medium mb-2">เบอร์โทรศัพท์ <span class="text-red-500">*</span></label>
                        <InputText id="delivery-phone" v-model="formData.deliveryTelephone" class="w-full" placeholder="กรอกเบอร์โทรศัพท์" />
                    </div>
                </div>

                <!-- Advance Payment Selection for employee -->
                <div class="mb-4 mt-4">
                    <label for="advance-payment-emp" class="block font-medium mb-2">รับเงินล่วงหน้า</label>
                    <div v-if="isLoadingAdvancePayments" class="flex justify-center py-2">
                        <ProgressSpinner style="width: 30px; height: 30px" strokeWidth="4" />
                    </div>
                    <MultiSelect
                        id="advance-payment-emp"
                        v-model="selectedAdvancePayments"
                        :options="advancePayments"
                        optionLabel="docno"
                        placeholder="เลือกเอกสารเงินล่วงหน้า"
                        class="w-full"
                        display="chip"
                        :disabled="isLoadingAdvancePayments || advancePayments.length === 0"
                    >
                        <template #option="slotProps">
                            <div class="flex align-items-center">
                                <div>{{ slotProps.option.docno }} - ฿{{ formatNumber(slotProps.option.balance_amount) }}</div>
                            </div>
                        </template>
                        <template #chip="slotProps">
                            <div>{{ slotProps.value.docno }} (฿{{ formatNumber(slotProps.value.balance_amount) }})</div>
                        </template>
                    </MultiSelect>
                    <small v-if="advancePayments.length === 0 && !isLoadingAdvancePayments" class="text-gray-500 dark:text-gray-400">ไม่พบรายการเงินล่วงหน้า</small>
                    <small v-else class="text-gray-500 dark:text-gray-400">เลือกเอกสารเงินล่วงหน้าที่ต้องการใช้</small>
                </div>

                <div class="mb-4 mt-4">
                    <label for="order-remark" class="block font-medium mb-2">หมายเหตุ</label>
                    <Textarea id="order-remark" v-model="formData.remark" rows="2" class="w-full" placeholder="ระบุหมายเหตุหรือข้อความอื่นๆ เช่น ช่วงเวลาที่สะดวกให้จัดส่ง คำแนะนำสำหรับพนักงานจัดส่ง" @input="updateOriginalRemark" />
                    <small class="text-gray-500 dark:text-gray-400">เช่น เวลาที่สะดวกให้จัดส่ง, คำแนะนำพิเศษ ฯลฯ</small>
                </div>
            </div>
        </div>

        <!-- Error message -->
        <Message v-if="errorMessage" severity="error" :closable="false" class="mb-4">{{ errorMessage }}</Message>

        <!-- Action buttons -->
        <div class="flex justify-between mt-6">
            <Button label="ย้อนกลับ" icon="pi pi-arrow-left" outlined @click="emit('prev-step')" />
            <Button
                :label="isLoadingPrices ? 'กำลังโหลดราคา...' : 'ยืนยันการสั่งซื้อ'"
                icon="pi pi-check"
                @click="handleCheckout"
                :loading="isCheckingOut || isLoadingPrices"
                :disabled="isSubmitting || isLoadingPrices || (userType === 'employee' && !formData.customerCode)"
            />
        </div>

        <!-- Terms and Conditions Dialog -->
        <Dialog v-model:visible="termsDialog" modal header="เงื่อนไขและข้อตกลง" :style="{ width: '90%', maxWidth: '500px' }" :draggable="false" :closeOnEscape="false" :closable="false">
            <div class="p-2">
                <div class="mb-5 text-gray-700">
                    <ol class="list-decimal pl-5 space-y-3">
                        <li>สินค้าที่ได้รับอาจมีการเปลี่ยนแพ็คเกจและปริมาณจากผู้ผลิต</li>
                        <li>ราคาสินค้า จำนวนสต๊อก อาจมีการแสดงผลคลาดเคลื่อน ในสินค้ากลุ่ม น้ำมันพืช กาแฟ น้ำตาล และสินค้าขาดตลาด ทางบริษัทขออนุญาต เปลี่ยนแปลงโดยไม่แจ้งให้ทราบล่วงหน้า</li>
                    </ol>
                </div>

                <div class="flex items-center mb-5">
                    <Checkbox v-model="termsAccepted" :binary="true" inputId="terms" />
                    <label for="terms" class="ml-2 text-gray-700 cursor-pointer">ข้าพเจ้าได้อ่านและยอมรับเงื่อนไขการสั่งซื้อสินค้า</label>
                </div>
            </div>

            <template #footer>
                <div class="flex justify-end">
                    <Button label="ยกเลิก" icon="pi pi-times" outlined @click="cancelTerms()" class="mr-2" />
                    <Button label="ยืนยัน" icon="pi pi-check" @click="confirmTerms()" :disabled="!termsAccepted" />
                </div>
            </template>
        </Dialog>

        <!-- Order Processing Dialog -->
        <Dialog v-model:visible="isOrderProcessing" modal :closable="false" :closeOnEscape="false" :style="{ width: '90%', maxWidth: '400px' }" :showHeader="false">
            <div class="flex flex-col items-center justify-center py-8">
                <ProgressSpinner style="width: 60px; height: 60px" strokeWidth="4" class="mb-4" />
                <h3 class="text-xl font-semibold text-primary mb-2">กำลังดำเนินการสั่งซื้อ</h3>
                <p class="text-gray-600 text-center">กรุณารอสักครู่...</p>
                <p class="text-gray-400 text-sm mt-2">กรุณาอย่าปิดหน้านี้</p>
            </div>
        </Dialog>
    </div>
</template>

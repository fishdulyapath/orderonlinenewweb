<script setup>
import CartService from '@/services/CartService';
import ProductService from '@/services/ProductService';
import { useCartStore } from '@/stores/cartStore';
import { useToast } from 'primevue/usetoast';
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';

// Import step components
import StepCart from '@/components/cart/StepCart.vue';
import StepComplete from '@/components/cart/StepComplete.vue';
import StepConfirmation from '@/components/cart/StepConfirmation.vue';

const activeStep = ref(0);
const toast = useToast();
const router = useRouter();
const cartStore = useCartStore();
const isLoading = ref(true);

// Login error dialog
const showLoginRequiredDialog = ref(false);
const loginErrorMessage = ref('');

// Order result data for completion page
const orderResult = ref({
    orderNumber: '',
    orderDate: '',
    orderTime: ''
});

// User data
const userType = ref('');
const userData = ref({});

// Cart data - will be passed to child components
const localCartItems = ref([]);
const hasCartChanges = ref(false);

// Pagination state
const currentPage = ref(1);
const pageSize = ref(5);
const totalCartCount = ref(0);
const totalPages = ref(1);
const isChangingPage = ref(false);

// Search state
const searchQuery = ref('');
const isSearching = ref(false);

// Stock loading state
const isLoadingStock = ref(false);

// Order data - shared between steps
const orderData = ref({
    deliveryMethod: 'pickup',
    employeeCode: '',
    customerCode: '',
    deliveryAddress: '',
    deliveryTelephone: '',
    // เพิ่มฟิลด์ใหม่
    send_type: '0',
    address: '',
    address_name: '',
    telephone: ''
});

// Initialize component
onMounted(() => checkAuthentication());

// Save changes before leaving
onBeforeUnmount(() => saveCartChanges());

// Authentication check
async function checkAuthentication() {
    isLoading.value = true;

    try {
        const token = localStorage.getItem('_token');

        if (!token) {
            toast.add({
                severity: 'warn',
                summary: 'กรุณาเข้าสู่ระบบ',
                detail: 'คุณจำเป็นต้องเข้าสู่ระบบก่อนเข้าถึงตะกร้าสินค้า',
                life: 3000
            });
            router.push('/auth/login');
            return;
        }

        // Get user type and data from storage
        userType.value = localStorage.getItem('_userType') || '';

        const userDataStr = localStorage.getItem('_userData');
        if (userDataStr) {
            try {
                userData.value = JSON.parse(userDataStr);

                // Pre-fill delivery info from user data
                orderData.value.deliveryAddress = userData.value.address || '';
                orderData.value.deliveryTelephone = userData.value.telephone || '';

                // Fetch cart items
                await fetchCartItems();
            } catch (error) {
                console.error('Error parsing user data:', error);
            }
        }
    } catch (error) {
        console.error('Error checking authentication:', error);
        router.push('/auth/login');
    } finally {
        isLoading.value = false;
    }
}

async function fetchCartItems(resetPage = false) {
    try {
        isChangingPage.value = true;

        // Reset to page 1 if requested (e.g., after delete/clear cart or search)
        if (resetPage) {
            currentPage.value = 1;
        }

        const response = await CartService.getCartItems(userData.value.user_code, currentPage.value, pageSize.value, searchQuery.value);
        if (response?.data) {
            const cartData = response.data.data || [];
            // อัปเดต localCartItems
            localCartItems.value = cartData.map((item) => ({
                ...item,
                id: item.guid_code,
                qty: parseInt(item.qty),
                price: parseFloat(item.price)
            }));

            // อัปเดต pagination state
            totalCartCount.value = response.data.total_count || cartData.length;
            totalPages.value = Math.ceil(totalCartCount.value / pageSize.value) || 1;

            // สำคัญ: ซิงค์กับ Pinia store เพื่อให้ MiniCart แสดงข้อมูลเดียวกัน
            cartStore.syncWithApiData(localCartItems.value);

            // อัปเดต totalCartCount ใน store สำหรับ MiniCart
            cartStore.setTotalCartCount(totalCartCount.value);

            // ดึงยอดรวมราคาและจำนวนจาก API
            await cartStore.fetchCartSummary();

            // ดึง stock สำหรับรายการที่โหลดมา
            await fetchStockForItems(localCartItems.value);
        }
    } catch (error) {
        console.error('Error fetching cart items:', error);
        // โค้ดจัดการข้อผิดพลาด
    } finally {
        isChangingPage.value = false;
    }
}

// เปลี่ยนหน้า pagination
async function changePage(page) {
    if (page < 1 || page > totalPages.value || page === currentPage.value) return;

    currentPage.value = page;
    await fetchCartItems();

    // Scroll to top of cart
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ค้นหาสินค้าในตะกร้า
async function searchCartItems(query) {
    searchQuery.value = query;
    isSearching.value = true;
    currentPage.value = 1; // กลับไปหน้าแรกเสมอเมื่อค้นหา
    await fetchCartItems(true); // reset to page 1 when searching
    isSearching.value = false;
}

// ล้างการค้นหา
async function clearSearch() {
    searchQuery.value = '';
    isSearching.value = true;
    currentPage.value = 1; // กลับไปหน้าแรกเมื่อล้างการค้นหา
    await fetchCartItems(true);
    isSearching.value = false;
}

// Refresh เฉพาะหน้าปัจจุบัน (ใช้เมื่อแก้ไข/ลบสินค้า)
async function refreshCurrentPage() {
    try {
        isChangingPage.value = true;

        const response = await CartService.getCartItems(userData.value.user_code, currentPage.value, pageSize.value, searchQuery.value);
        if (response?.data) {
            const cartData = response.data.data || [];

            // อัปเดต pagination state ก่อน
            totalCartCount.value = response.data.total_count || 0;
            totalPages.value = Math.ceil(totalCartCount.value / pageSize.value) || 1;

            // ถ้าหน้าปัจจุบันเกินจำนวนหน้าที่มี (เช่น ลบสินค้าจนหมดหน้า) ให้กลับไปหน้าสุดท้ายที่มี
            if (currentPage.value > totalPages.value && totalPages.value > 0) {
                currentPage.value = totalPages.value;
                // เรียก API อีกครั้งเพื่อดึงข้อมูลหน้าที่ถูกต้อง
                await fetchCartItems(false);
                return;
            }

            // อัปเดต localCartItems
            localCartItems.value = cartData.map((item) => ({
                ...item,
                id: item.guid_code,
                qty: parseInt(item.qty),
                price: parseFloat(item.price)
            }));

            // ซิงค์กับ Pinia store
            cartStore.syncWithApiData(localCartItems.value);
            cartStore.setTotalCartCount(totalCartCount.value);

            // ดึงยอดรวมราคาและจำนวนจาก API
            await cartStore.fetchCartSummary();

            // ดึง stock สำหรับรายการที่โหลดมา (เฉพาะหน้าปัจจุบัน)
            await fetchStockForItems(localCartItems.value);
        }
    } catch (error) {
        console.error('Error refreshing current page:', error);
    } finally {
        isChangingPage.value = false;
    }
}

// ดึง stock สำหรับรายการสินค้าที่โหลดมาใหม่
async function fetchStockForItems(items) {
    try {
        isLoadingStock.value = true;

        // แยกสินค้าปกติ (item_type != '3') และสินค้าชุด (item_type === '3')
        const normalProducts = items.filter((item) => item.item_type !== '3');
        const setProducts = items.filter((item) => item.item_type === '3');

        // ดึง stock สำหรับสินค้าปกติ
        if (normalProducts.length > 0) {
            const stockItems = normalProducts.map((item) => ({
                item_code: item.item_code,
                unit_code: item.unit_code
            }));

            const response = await CartService.getCartItemStock(stockItems);
            if (response?.data?.success && response.data.data) {
                for (const stockItem of response.data.data) {
                    updateItemBalanceQty(stockItem.item_code, stockItem.balance_qty, stockItem.unit_code);
                }
            }
        }

        // ดึง stock สำหรับสินค้าชุด
        for (const item of setProducts) {
            // โหลดรายการสินค้าย่อย
            await cartStore.fetchSetItems(item.item_code);

            // ดึง balance_qty จาก ProductService
            const response = await ProductService.getProductSetByItemCode(item.item_code);
            if (response?.data && response.data.balance_qty !== undefined) {
                updateItemBalanceQty(item.item_code, response.data.balance_qty);
            }
        }
    } catch (error) {
        console.error('Error fetching stock for items:', error);
    } finally {
        isLoadingStock.value = false;
    }
}

// Format cart items for API
function formatCartItemsForApi(items) {
    return items.map((item) => ({
        creator_code: userData.value.user_code,
        cust_code: userData.value.user_code,
        item_code: item.item_code,
        item_name: item.item_name,
        qty: item.qty.toString(),
        price: item.price.toString(),
        unit_code: item.unit_code || 'ชิ้น',
        guid_code: item.guid_code || item.id,
        barcode: item.barcode || '',
        wh_code: item.wh_code || 'MMA01',
        shelf_code: item.shelf_code || 'SH101',
        ratio: item.ratio || '1',
        stand_value: item.stand_value || '1',
        divide_value: item.divide_value || '1',
        item_type: item.item_type || '0', // เพิ่ม item_type (default = 0 สินค้าปกติ, 3 = สินค้าชุด)
        create_datetime: new Date().toISOString().replace('T', ' ').substring(0, 23)
    }));
}

// Save cart changes
async function saveCartChanges() {
    if (!hasCartChanges.value) return;

    try {
        const cartItemsData = formatCartItemsForApi(localCartItems.value);
        await CartService.updateCartItemQuantity(cartItemsData);
        hasCartChanges.value = false;
    } catch (error) {
        console.error('Error saving cart changes:', error);
    }
}

// Calculate totals
function calculateTotals() {
    const totalAmount = localCartItems.value.reduce((total, item) => total + parseFloat(item.price) * parseInt(item.qty), 0);

    const totalItems = localCartItems.value.reduce((count, item) => count + parseInt(item.qty), 0);

    return { totalAmount, totalItems };
}

// Update cart item
async function updateCartItem(item) {
    try {
        const cartItemData = formatCartItemsForApi([item]);
        await CartService.updateCartItemQuantity(cartItemData);
        hasCartChanges.value = false;

        // ซิงค์ข้อมูลกับ store โดยไม่เรียก API ซ้ำ
        cartStore.syncWithApiData(localCartItems.value);

        // อัปเดตยอดรวมจาก API
        await cartStore.fetchCartSummary();
    } catch (error) {
        console.error('Error updating cart item:', error);
        throw error;
    }
}

// Update item balance qty (สำหรับสินค้าปกติและสินค้าชุด)
// ต้องใช้ทั้ง itemCode และ unitCode เพราะสินค้าเดียวกันอาจมีหลาย unit
function updateItemBalanceQty(itemCode, balanceQty, unitCode = null) {
    // console.log('[CartView] updateItemBalanceQty called:', itemCode, unitCode, balanceQty);
    let itemIndex;

    if (unitCode) {
        // ค้นหาด้วยทั้ง item_code และ unit_code
        itemIndex = localCartItems.value.findIndex((i) => i.item_code === itemCode && i.unit_code === unitCode);
    } else {
        // กรณีสินค้าชุด ค้นหาด้วย item_code อย่างเดียว
        itemIndex = localCartItems.value.findIndex((i) => i.item_code === itemCode);
    }

    // console.log('[CartView] Found item at index:', itemIndex);
    if (itemIndex !== -1) {
        // ใช้วิธีนี้เพื่อให้ Vue detect การเปลี่ยนแปลง
        localCartItems.value[itemIndex] = {
            ...localCartItems.value[itemIndex],
            balance_qty: balanceQty
        };
        // console.log('[CartView] Updated item:', localCartItems.value[itemIndex]);
    }
}

// Process checkout
async function processCheckout(finalOrderData) {
    try {
        // Save any pending changes
        await saveCartChanges();

        //console.log('Final order data received:', finalOrderData);

        // Create final order data
        const checkoutData = {
            items: finalOrderData.items, // ใช้ items จาก finalOrderData ที่มี tax_type แล้ว
            deliveryMethod: finalOrderData.deliveryMethod,
            employeeCode: finalOrderData.employeeCode,
            customerCode: finalOrderData.customerCode,
            deliveryAddress: finalOrderData.deliveryMethod === 'delivery' ? finalOrderData.deliveryAddress : null,
            deliveryTelephone: finalOrderData.deliveryMethod === 'delivery' ? finalOrderData.deliveryTelephone : null,
            // แก้ไขส่วนนี้
            send_type: finalOrderData.send_type || (finalOrderData.deliveryMethod === 'delivery' ? '1' : '0'),
            address: finalOrderData.address || userData.value.address || '',
            // ส่งค่า address_name ที่ถูกต้องไปยัง cartStore
            address_name: finalOrderData.address_name || '',
            telephone: finalOrderData.telephone || finalOrderData.deliveryTelephone || userData.value.telephone || '',
            remark: finalOrderData.remark || '',
            // เพิ่มฟิลด์ใหม่สำหรับวันที่จัดส่งและเครดิต
            send_date: finalOrderData.send_date || null,
            send_day: finalOrderData.send_day || null,
            credit_day: finalOrderData.credit_day || null,
            credit_date: finalOrderData.credit_date || null
        };

        //console.log('Checkout data being sent to store:', checkoutData);

        try {
            const result = await cartStore.checkoutCart(checkoutData);

            if (result?.success) {
                // Store order details for completion page
                const now = new Date();
                orderResult.value = {
                    orderNumber: result.orderNumber || cartStore.generateOrderNumber(),
                    orderDate: now.toLocaleDateString('th-TH', {
                        year: 'numeric',
                        month: 'long',
                        day: 'numeric'
                    }),
                    orderTime: now.toLocaleTimeString('th-TH', {
                        hour: '2-digit',
                        minute: '2-digit'
                    })
                };

                // Clear cart after successful checkout
                localCartItems.value = [];
                hasCartChanges.value = false;

                // Move to complete step
                activeStep.value = 2;

                toast.add({
                    severity: 'success',
                    summary: 'สั่งซื้อสำเร็จ',
                    detail: 'ขอบคุณสำหรับการสั่งซื้อ',
                    life: 3000
                });

                return true;
            } else {
                toast.add({
                    severity: 'error',
                    summary: 'เกิดข้อผิดพลาด',
                    detail: result?.message || 'ไม่สามารถดำเนินการสั่งซื้อได้',
                    life: 3000
                });
                return false;
            }
        } catch (error) {
            console.error('Checkout error:', error);

            // ตรวจสอบว่าเป็น error กรณี Customer Code Not Found หรือไม่
            if (error.message && error.message.startsWith('LOGIN_REQUIRED:')) {
                // แสดง dialog แจ้งเตือน
                loginErrorMessage.value = error.message.substring(14); // ตัด "LOGIN_REQUIRED:" ออก
                showLoginRequiredDialog.value = true;
                return false;
            }

            // กรณีเกิด error อื่นๆ
            toast.add({
                severity: 'error',
                summary: 'เกิดข้อผิดพลาด',
                detail: 'ไม่สามารถดำเนินการสั่งซื้อได้',
                life: 3000
            });
            return false;
        }
    } catch (error) {
        console.error('Checkout error:', error);
        toast.add({
            severity: 'error',
            summary: 'เกิดข้อผิดพลาด',
            detail: 'ไม่สามารถดำเนินการสั่งซื้อได้',
            life: 3000
        });
        return false;
    }
}

// Step navigation
function nextStep() {
    if (activeStep.value < 2) activeStep.value++;
}

function prevStep() {
    if (activeStep.value > 0) activeStep.value--;
}

function goToShop() {
    saveCartChanges();
    router.push('/');
}

function resetStepper() {
    activeStep.value = 0;
    router.push('/');
}

// ฟังก์ชันสำหรับ redirect ไปยังหน้า login เมื่อมีปัญหา Customer Code Not Found
function redirectToLogin() {
    // ปิด dialog
    showLoginRequiredDialog.value = false;

    // ล้างข้อมูล user ใน localStorage เพราะมีปัญหา
    localStorage.removeItem('_userData');
    localStorage.removeItem('_token');

    // นำผู้ใช้ไปยังหน้า login
    router.push('/auth/login');
}
</script>

<template>
    <div class="flex justify-center bg-gray-100 dark:bg-gray-900 w-full min-h-screen p-4">
        <!-- Loading state -->
        <div v-if="isLoading" class="flex justify-center items-center h-screen w-full">
            <ProgressSpinner style="width: 50px" />
        </div>

        <div v-else class="w-full max-w-6xl flex flex-col gap-4">
            <!-- Header -->
            <div class="flex justify-between items-center p-3 sm:p-4 bg-white dark:bg-gray-800 shadow-sm rounded-t-lg">
                <h1 class="text-xl sm:text-2xl font-bold">
                    ตะกร้าสินค้า
                    <span v-if="userType === 'customer'" class="text-sm text-primary-500">(ลูกค้า)</span>
                    <span v-else-if="userType === 'employee'" class="text-sm text-orange-500">(พนักงาน)</span>
                </h1>
                <Button v-if="activeStep === 0" icon="pi pi-arrow-left" label="เลือกซื้อสินค้าต่อ" text @click="goToShop" class="hidden sm:flex" />
            </div>

            <!-- Stepper header -->
            <div class="bg-white dark:bg-gray-800 p-4 rounded-lg shadow-sm">
                <div key="steps-component">
                    <Steps
                        :model="[
                            { label: 'สินค้าในตะกร้า', icon: 'pi pi-shopping-cart' },
                            { label: 'ยืนยันการสั่งซื้อ', icon: 'pi pi-check-square' },
                            { label: 'สั่งซื้อสำเร็จ', icon: 'pi pi-check-circle' }
                        ]"
                        :activeStep="activeStep"
                        :readonly="true"
                    />
                </div>
            </div>

            <!-- Stepper content -->
            <div class="bg-white dark:bg-gray-800 p-4 rounded-lg shadow-sm">
                <div v-if="activeStep === 0">
                    <StepCart
                        :cartItems="localCartItems"
                        :userType="userType"
                        :currentPage="currentPage"
                        :totalPages="totalPages"
                        :totalCartCount="totalCartCount"
                        :isChangingPage="isChangingPage"
                        :cartTotalPrice="cartStore.cartTotalPrice"
                        :cartTotalQty="cartStore.cartTotalQty"
                        :searchQuery="searchQuery"
                        :isSearching="isSearching"
                        :isLoadingStock="isLoadingStock"
                        @update-item="updateCartItem"
                        @set-cart-changed="hasCartChanges = true"
                        @refresh-cart="refreshCurrentPage"
                        @update-balance-qty="updateItemBalanceQty"
                        @change-page="changePage"
                        @search="searchCartItems"
                        @clear-search="clearSearch"
                        @next-step="nextStep"
                        @go-to-shop="goToShop"
                    />
                </div>

                <div v-else-if="activeStep === 1">
                    <StepConfirmation :cartItems="localCartItems" :userType="userType" :userData="userData" :orderData="orderData" :totals="calculateTotals()" @prev-step="prevStep" @process-checkout="processCheckout" />
                </div>

                <div v-else-if="activeStep === 2">
                    <StepComplete :orderNumber="orderResult.orderNumber" :orderDate="orderResult.orderDate" :orderTime="orderResult.orderTime" @go-to-shop="resetStepper" />
                </div>
            </div>
        </div>

        <!-- Dialog สำหรับแสดงเมื่อพบข้อผิดพลาด Customer Code Not Found -->
        <Dialog v-model:visible="showLoginRequiredDialog" :modal="true" :closable="false" header="แจ้งเตือนสำคัญ" :style="{ width: '90%', maxWidth: '500px' }">
            <div class="flex items-center mb-4">
                <i class="pi pi-exclamation-triangle text-yellow-500 mr-3" style="font-size: 2rem"></i>
                <div>{{ loginErrorMessage || 'รหัสลูกค้าเป็นค่าว่างไม่สามารถบันทึกได้ กรุณาเข้าสู่ระบบใหม่' }}</div>
            </div>
            <template #footer>
                <div class="flex justify-end">
                    <Button label="เข้าสู่ระบบใหม่" icon="pi pi-sign-in" @click="redirectToLogin" autofocus />
                </div>
            </template>
        </Dialog>
    </div>
</template>

<script setup>
import CartService from '@/services/CartService';
import ProductService from '@/services/ProductService';
import { useCartStore } from '@/stores/cartStore';
import { useConfirm } from 'primevue/useconfirm';
import { useToast } from 'primevue/usetoast';
import Tag from 'primevue/tag';
import { computed, onMounted, ref, watch } from 'vue';

const props = defineProps({
    cartItems: {
        type: Array,
        required: true
    },
    userType: {
        type: String,
        default: ''
    },
    // Pagination props
    currentPage: {
        type: Number,
        default: 1
    },
    totalPages: {
        type: Number,
        default: 1
    },
    totalCartCount: {
        type: Number,
        default: 0
    },
    isChangingPage: {
        type: Boolean,
        default: false
    },
    // ยอดรวมจาก API (สำหรับ pagination)
    cartTotalPrice: {
        type: Number,
        default: 0
    },
    cartTotalQty: {
        type: Number,
        default: 0
    },
    // Search props
    searchQuery: {
        type: String,
        default: ''
    },
    isSearching: {
        type: Boolean,
        default: false
    },
    // Stock loading prop
    isLoadingStock: {
        type: Boolean,
        default: false
    }
});

const emit = defineEmits(['update-item', 'set-cart-changed', 'next-step', 'go-to-shop', 'refresh-cart', 'update-balance-qty', 'change-page', 'search', 'clear-search']);

const confirm = useConfirm();
const toast = useToast();
const cartStore = useCartStore();

// State สำหรับ expand/collapse รายการสินค้าย่อย
const expandedItems = ref(new Set());

// State สำหรับ dialog แสดงปัญหา stock
const showStockIssuesDialog = ref(false);
const stockIssues = ref([]);
const isValidatingStock = ref(false);

// State สำหรับ search input
const localSearchQuery = ref('');

// Local references to cart data
const items = computed(() => props.cartItems);

// Sync local search with prop
watch(
    () => props.searchQuery,
    (newVal) => {
        localSearchQuery.value = newVal;
    },
    { immediate: true }
);

// ฟังก์ชันค้นหา
function handleSearch() {
    emit('search', localSearchQuery.value);
}

// ล้างการค้นหา
function handleClearSearch() {
    localSearchQuery.value = '';
    emit('clear-search');
}

// ค้นหาเมื่อกด Enter
function handleSearchKeydown(event) {
    if (event.key === 'Enter') {
        handleSearch();
    }
}

// Calculate totals (ใช้ค่าจาก API ถ้ามี, fallback เป็นการคำนวณจาก items ที่โหลดมา)
const totalAmount = computed(() => {
    if (props.cartTotalPrice > 0) return props.cartTotalPrice;
    return items.value.reduce((total, item) => total + parseFloat(item.price) * parseInt(item.qty), 0);
});
const totalItems = computed(() => {
    if (props.cartTotalQty > 0) return props.cartTotalQty;
    return items.value.reduce((count, item) => count + parseInt(item.qty), 0);
});

// Pagination pages to display
const paginationPages = computed(() => {
    const pages = [];
    const total = props.totalPages;
    const current = props.currentPage;

    if (total <= 7) {
        // แสดงทุกหน้าถ้าน้อยกว่า 7 หน้า
        for (let i = 1; i <= total; i++) {
            pages.push(i);
        }
    } else {
        // แสดงหน้าแรก
        pages.push(1);

        if (current > 3) {
            pages.push('...');
        }

        // แสดงหน้ารอบๆ หน้าปัจจุบัน
        const start = Math.max(2, current - 1);
        const end = Math.min(total - 1, current + 1);

        for (let i = start; i <= end; i++) {
            pages.push(i);
        }

        if (current < total - 2) {
            pages.push('...');
        }

        // แสดงหน้าสุดท้าย
        pages.push(total);
    }

    return pages;
});

// Check if item exceeds its stock balance
const isExceedingStock = (item) => {
    // ตรวจสอบว่ามี balance_qty และเป็นค่าที่ใช้งานได้
    if (item.balance_qty !== undefined && item.balance_qty !== null) {
        const balanceQty = parseFloat(item.balance_qty);
        return !isNaN(balanceQty) && parseInt(item.qty) > balanceQty;
    }
    return false;
};

// Check if item is out of stock
const isOutOfStock = (item) => {
    // ตรวจสอบว่ามี balance_qty และเป็นค่าที่ใช้งานได้
    if (item.balance_qty !== undefined && item.balance_qty !== null) {
        const balanceQty = parseFloat(item.balance_qty);
        return !isNaN(balanceQty) && balanceQty <= 0;
    }
    return false;
};

// Get maximum available stock for an item
const getMaxAvailable = (item) => {
    if (item.balance_qty !== undefined && item.balance_qty !== null) {
        const balanceQty = parseFloat(item.balance_qty);
        return !isNaN(balanceQty) ? Math.max(0, balanceQty) : 0;
    }
    return 0;
};

// Watch for cart items changes to adjust quantities if needed
watch(
    items,
    () => {
        items.value.forEach((item) => {
            // ถ้าจำนวนในตะกร้าเกินกว่าสต็อกที่มี ให้ปรับลดจำนวนให้อัตโนมัติ
            if (isExceedingStock(item)) {
                const maxQty = getMaxAvailable(item);
                if (maxQty > 0) {
                    updateItemQuantity(item, maxQty);
                    toast.add({
                        severity: 'info',
                        summary: 'ปรับจำนวนสินค้า',
                        detail: `ปรับจำนวน ${item.item_name} เป็น ${maxQty} ${item.unit_code} ตามสต็อกที่มี`,
                        life: 1500
                    });
                }
            }
        });
    },
    { deep: true, immediate: true }
);

// Handle quantity changes
async function increaseQuantity(item) {
    try {
        // ตรวจสอบก่อนว่าเพิ่มจำนวนแล้วจะเกินสต็อกหรือไม่
        if (item.balance_qty !== undefined && item.balance_qty !== null) {
            const balanceQty = parseFloat(item.balance_qty);
            if (!isNaN(balanceQty) && parseInt(item.qty) + 1 > balanceQty) {
                toast.add({
                    severity: 'warn',
                    summary: 'สต็อกไม่เพียงพอ',
                    detail: `สินค้าคงเหลือในสต็อก ${balanceQty} ${item.unit_code}`,
                    life: 1500
                });
                return;
            }
        }

        // แปลงค่าเป็นตัวเลขก่อนบวก
        const newQty = parseInt(item.qty) + 1;
        item.qty = newQty;
        emit('set-cart-changed');
        await updateItemInCart(item);
    } catch (error) {
        console.error('Error updating quantity:', error);
        toast.add({
            severity: 'error',
            summary: 'เกิดข้อผิดพลาด',
            detail: 'ไม่สามารถเพิ่มจำนวนสินค้าได้',
            life: 1500
        });
        // แปลงค่าเป็นตัวเลขก่อนลบ
        item.qty = parseInt(item.qty) - 1;
    }
}

async function decreaseQuantity(item) {
    // แปลงค่าเป็นตัวเลขก่อนเปรียบเทียบ
    if (parseInt(item.qty) > 1) {
        try {
            // แปลงค่าเป็นตัวเลขก่อนลบ
            const newQty = parseInt(item.qty) - 1;
            item.qty = newQty;
            emit('set-cart-changed');
            await updateItemInCart(item);
        } catch (error) {
            console.error('Error updating quantity:', error);
            toast.add({
                severity: 'error',
                summary: 'เกิดข้อผิดพลาด',
                detail: 'ไม่สามารถลดจำนวนสินค้าได้',
                life: 1500
            });
            // แปลงค่าเป็นตัวเลขก่อนบวก
            item.qty = parseInt(item.qty) + 1;
        }
    }
}

// Update item quantity with specific value
async function updateItemQuantity(item, newQty) {
    try {
        const updatedItem = {
            ...item,
            qty: newQty
        };

        emit('update-item', updatedItem);
        emit('set-cart-changed');
    } catch (error) {
        console.error('Error updating item quantity:', error);
    }
}

// Update item in cart
async function updateItemInCart(item) {
    try {
        // ตรวจสอบให้แน่ใจว่า qty เป็นตัวเลข
        const updatedItem = {
            ...item,
            qty: parseInt(item.qty)
        };

        emit('update-item', updatedItem);
        toast.add({
            severity: 'success',
            summary: 'อัพเดทสินค้า',
            detail: `ปรับจำนวน ${item.item_name} เป็น ${item.qty} ชิ้นแล้ว`,
            life: 1500
        });
    } catch (error) {
        console.error('Error updating cart item:', error);
        throw error;
    }
}

// Remove item from cart
async function removeItem(itemId) {
    try {
        // Remove from cart store
        await cartStore.removeFromCart(itemId);

        // อัพเดต items ตามข้อมูลจาก store โดยตรง
        emit('refresh-cart');

        toast.add({
            severity: 'info',
            summary: 'ลบสินค้า',
            detail: 'ลบสินค้าออกจากตะกร้าแล้ว',
            life: 1500
        });
    } catch (error) {
        console.error('Error removing item:', error);
        toast.add({
            severity: 'error',
            summary: 'เกิดข้อผิดพลาด',
            detail: 'ไม่สามารถลบสินค้าได้',
            life: 1500
        });
    }
}

// Clear cart
async function clearCart() {
    try {
        // Clear cart store
        await cartStore.clearCart();

        // emit event ให้ parent component เรียก fetchCartItems ใหม่
        emit('refresh-cart');

        toast.add({
            severity: 'info',
            summary: 'ล้างตะกร้า',
            detail: 'นำสินค้าทั้งหมดออกจากตะกร้าแล้ว',
            life: 1500
        });
    } catch (error) {
        console.error('Error clearing cart:', error);
        toast.add({
            severity: 'error',
            summary: 'เกิดข้อผิดพลาด',
            detail: 'ไม่สามารถล้างตะกร้าได้',
            life: 1500
        });
    }
}

// Toggle expand/collapse สำหรับสินค้าชุด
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

// โหลดรายการสินค้าย่อยสำหรับสินค้าชุดเมื่อ component mount
// (stock จะถูกดึงจาก CartView.vue แล้ว ไม่ต้องดึงซ้ำที่นี่)
onMounted(async () => {
    // โหลดข้อมูลสำหรับสินค้าชุด (item_type === '3') เฉพาะรายการสินค้าย่อย
    const setProducts = items.value.filter((item) => item.item_type === '3');

    for (const item of setProducts) {
        // โหลดรายการสินค้าย่อยสำหรับแสดง expand
        await cartStore.fetchSetItems(item.item_code);
    }
});

// Confirmation dialogs
function confirmRemoveItem(item) {
    confirm.require({
        message: `คุณต้องการลบ ${item.item_name} ออกจากตะกร้าใช่หรือไม่?`,
        header: 'ยืนยันการลบ',
        icon: 'pi pi-exclamation-triangle',
        acceptLabel: 'ใช่, ลบเลย',
        rejectLabel: 'ยกเลิก',
        acceptClass: 'p-button-danger',
        accept: () => removeItem(item.id)
    });
}

function confirmClearCart() {
    confirm.require({
        message: 'คุณต้องการล้างตะกร้าทั้งหมดใช่หรือไม่?',
        header: 'ยืนยันการล้างตะกร้า',
        icon: 'pi pi-exclamation-triangle',
        acceptLabel: 'ใช่, ล้างเลย',
        rejectLabel: 'ยกเลิก',
        acceptClass: 'p-button-danger',
        accept: clearCart
    });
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

function getProductImage(itemCode) {
    return itemCode ? ProductService.getProductImageUrl(itemCode) : 'https://upload.wikimedia.org/wikipedia/commons/1/14/No_Image_Available.jpg';
}

function handleImageError(event) {
    event.target.src = 'https://upload.wikimedia.org/wikipedia/commons/1/14/No_Image_Available.jpg';
}

// Navigation
async function proceedToCheckout() {
    if (items.value.length === 0) {
        toast.add({
            severity: 'warn',
            summary: 'ตะกร้าว่างเปล่า',
            detail: 'กรุณาเพิ่มสินค้าในตะกร้าก่อนดำเนินการต่อ',
            life: 1500
        });
        return;
    }

    // ตรวจสอบ stock จาก API (ครอบคลุมทุกรายการในตะกร้า รวมที่ยังไม่ได้โหลด)
    try {
        isValidatingStock.value = true;

        // ดึง user_code จาก localStorage
        const userData = localStorage.getItem('_userData');
        const userObj = userData ? JSON.parse(userData) : null;
        const custCode = userObj?.user_code;

        if (!custCode) {
            toast.add({
                severity: 'error',
                summary: 'เกิดข้อผิดพลาด',
                detail: 'ไม่พบข้อมูลลูกค้า กรุณาเข้าสู่ระบบใหม่',
                life: 3000
            });
            return;
        }

        const response = await CartService.validateCartStock(custCode);

        if (response?.data?.success) {
            if (response.data.is_valid) {
                // ไม่มีปัญหา stock ดำเนินการต่อได้
                emit('next-step');
            } else {
                // มีปัญหา stock แสดง dialog
                stockIssues.value = response.data.stock_issues || [];
                showStockIssuesDialog.value = true;
            }
        } else {
            // API error แต่ให้ดำเนินการต่อได้ (fallback)
            console.warn('validateCartStock API returned unsuccessful response');
            emit('next-step');
        }
    } catch (error) {
        console.error('Error validating cart stock:', error);
        // กรณี API error ให้แสดง error และไม่ให้ไปหน้าถัดไป
        toast.add({
            severity: 'error',
            summary: 'ไม่สามารถตรวจสอบสต็อกได้',
            detail: 'เกิดข้อผิดพลาดในการตรวจสอบสต็อกสินค้า กรุณาลองใหม่อีกครั้ง',
            life: 5000
        });
        return;
    } finally {
        isValidatingStock.value = false;
    }
}

// ปิด dialog และ refresh ตะกร้า
function closeStockIssuesDialog() {
    showStockIssuesDialog.value = false;
    stockIssues.value = [];
    // refresh cart เพื่ออัปเดต stock ใหม่
    emit('refresh-cart');
}

function validateQuantity(item) {
    // ถ้าค่าว่างเปล่าหรือไม่ใช่ตัวเลข ให้กำหนดเป็น 1
    if (item.qty === '' || isNaN(parseInt(item.qty))) {
        item.qty = 1;
        updateItemInCart(item);
        return;
    }

    // แปลงให้เป็นตัวเลข
    let numValue = parseInt(item.qty);

    // ตรวจสอบว่าไม่ต่ำกว่า 1
    if (numValue < 1) {
        item.qty = 1;
        updateItemInCart(item);
        return;
    }

    // Check if quantity exceeds available stock
    if (item.balance_qty !== undefined && item.balance_qty !== null) {
        const balanceQty = parseFloat(item.balance_qty);
        if (!isNaN(balanceQty) && numValue > balanceQty && balanceQty > 0) {
            numValue = balanceQty;
            toast.add({
                severity: 'info',
                summary: 'ปรับจำนวนสินค้า',
                detail: `ปรับจำนวนเป็น ${numValue} ${item.unit_code} ตามสต็อกที่มี`,
                life: 1500
            });
        }
    }

    // ตัดศูนย์นำหน้า
    item.qty = numValue;

    // อัพเดทสินค้า
    emit('set-cart-changed');
    updateItemInCart(item);
}

// ฟังก์ชันสำหรับจำกัดให้พิมพ์ได้เฉพาะตัวเลข
function handleQuantityKeydown(event) {
    // อนุญาตให้กดปุ่มตัวเลข 0-9 บนคีย์บอร์ดหลักหรือปุ่มตัวเลขด้านข้าง
    const isNumber = /^[0-9]$/.test(event.key);
    // อนุญาตให้กดปุ่ม backspace, delete, tab, arrows
    const isControl = ['Backspace', 'Delete', 'Tab', 'ArrowLeft', 'ArrowRight'].includes(event.key);

    if (!isNumber && !isControl) {
        event.preventDefault();
    }
}
</script>

<template>
    <!-- Empty cart -->
    <div v-if="items.length === 0 && !searchQuery" class="flex flex-col items-center justify-center p-8 text-center">
        <i class="pi pi-shopping-cart text-5xl text-gray-300 dark:text-gray-600 mb-4"></i>
        <h3 class="text-xl font-medium mb-2">ตะกร้าของคุณว่างเปล่า</h3>
        <p class="text-gray-500 dark:text-gray-400 mb-4">เพิ่มสินค้าที่คุณต้องการลงในตะกร้า</p>
        <Button label="เลือกซื้อสินค้า" icon="pi pi-shopping-bag" @click="emit('go-to-shop')" />
    </div>

    <!-- Cart content -->
    <div v-else>
        <div class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 mb-4">
            <h2 class="text-xl font-bold">รายการสินค้าในตะกร้า</h2>

            <!-- Search Box -->
            <div class="flex items-center gap-2 w-full sm:w-auto">
                <div class="relative flex-grow sm:flex-grow-0">
                    <i class="pi pi-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400"></i>
                    <input
                        type="text"
                        v-model="localSearchQuery"
                        placeholder="ค้นหาสินค้า..."
                        class="w-full sm:w-64 pl-10 pr-10 py-2 border border-gray-300 dark:border-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 dark:bg-gray-700 dark:text-white"
                        @keydown="handleSearchKeydown"
                    />
                    <button v-if="localSearchQuery" @click="handleClearSearch" class="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">
                        <i class="pi pi-times"></i>
                    </button>
                </div>
                <Button icon="pi pi-search" @click="handleSearch" :loading="isSearching" :disabled="isSearching" />
            </div>
        </div>

        <!-- Search result info -->
        <div v-if="searchQuery" class="mb-4 p-3 bg-blue-50 dark:bg-blue-900/20 rounded-lg flex items-center justify-between">
            <span class="text-sm text-blue-700 dark:text-blue-300">
                <i class="pi pi-filter mr-2"></i>
                ผลการค้นหา "{{ searchQuery }}" พบ {{ totalCartCount }} รายการ
            </span>
            <Button label="ล้างการค้นหา" icon="pi pi-times" text size="small" @click="handleClearSearch" />
        </div>

        <!-- No search results -->
        <div v-if="items.length === 0 && searchQuery" class="flex flex-col items-center justify-center p-8 text-center">
            <i class="pi pi-search text-5xl text-gray-300 dark:text-gray-600 mb-4"></i>
            <h3 class="text-xl font-medium mb-2">ไม่พบสินค้าที่ค้นหา</h3>
            <p class="text-gray-500 dark:text-gray-400 mb-4">ลองค้นหาด้วยคำค้นอื่น หรือล้างการค้นหา</p>
            <Button label="ล้างการค้นหา" icon="pi pi-times" outlined @click="handleClearSearch" />
        </div>

        <!-- Cart items -->
        <div v-if="items.length > 0" class="mb-4">
            <div v-for="(item, index) in items" :key="item.id">
                <div :class="['flex items-start gap-3 sm:gap-4', index !== items.length - 1 ? 'border-b border-gray-100 dark:border-gray-700 pb-4 mb-4' : '']">
                    <!-- Product image -->
                    <div class="w-20 h-20 sm:w-24 sm:h-24 overflow-hidden rounded-md flex-shrink-0 border border-gray-200 dark:border-gray-700">
                        <img :src="getProductImage(item.item_code)" :alt="item.item_code" class="w-full h-full object-contain" @error="handleImageError" />
                    </div>

                    <!-- Product details -->
                    <div class="flex flex-col flex-grow">
                        <div class="flex justify-between items-start mb-2">
                            <div class="mr-2">
                                <div class="text-base sm:text-lg font-medium">
                                    {{ item.item_code }}
                                </div>
                                <div class="flex items-center gap-2 flex-wrap">
                                    <div class="text-base sm:text-lg font-medium">
                                        {{ item.item_name }}
                                    </div>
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
                                <div v-if="item.category" class="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mb-1">
                                    {{ item.category }}
                                </div>

                                <!-- Stock status warning -->
                                <div v-if="isLoadingStock" class="text-sm text-gray-400 mt-1 flex items-center">
                                    <i class="pi pi-spin pi-spinner mr-2"></i>
                                    <span class="animate-pulse">กำลังโหลดข้อมูลสต็อก...</span>
                                </div>
                                <div v-else-if="isOutOfStock(item)" class="text-sm text-red-500 mt-1 flex items-center"><i class="pi pi-exclamation-circle mr-1"></i> สินค้าหมด</div>
                                <div v-else-if="isExceedingStock(item)" class="text-sm text-orange-500 mt-1 flex items-center"><i class="pi pi-exclamation-triangle mr-1"></i> เกินจำนวนในสต็อก (คงเหลือ: {{ formatNumber(item.balance_qty) }})</div>
                                <div v-else-if="item.balance_qty !== undefined" class="text-sm text-gray-500 mt-1">
                                    คงเหลือในสต็อก: {{ formatNumber(item.balance_qty) }}
                                    {{ item.unit_code }}
                                </div>
                            </div>
                            <Button icon="pi pi-trash" severity="danger" text rounded @click="confirmRemoveItem(item)" />
                        </div>

                        <!-- Price and quantity -->
                        <div class="flex justify-between items-end mt-auto">
                            <div class="flex items-center">
                                <Button icon="pi pi-minus" text rounded class="p-button-sm border border-gray-200 dark:border-gray-700" @click="decreaseQuantity(item)" :disabled="parseInt(item.qty) <= 1" />

                                <!-- แทนที่ span ด้วย input -->
                                <input
                                    type="text"
                                    v-model="item.qty"
                                    class="mx-2 text-center w-10 text-base border-0 focus:outline-none focus:ring-0 bg-transparent"
                                    @blur="validateQuantity(item)"
                                    @keydown="handleQuantityKeydown($event)"
                                    :class="{
                                        'text-red-500': isOutOfStock(item) || isExceedingStock(item)
                                    }"
                                />

                                <Button
                                    icon="pi pi-plus"
                                    text
                                    rounded
                                    class="p-button-sm border border-gray-200 dark:border-gray-700"
                                    @click="increaseQuantity(item)"
                                    :disabled="isOutOfStock(item) || (item.balance_qty !== undefined && parseInt(item.qty) >= parseFloat(item.balance_qty))"
                                />
                            </div>
                            <div class="flex flex-col items-end">
                                <span class="text-lg sm:text-xl font-bold">฿{{ formatNumber(item.price * item.qty) }}</span>
                                <span class="text-xs sm:text-sm text-gray-500 dark:text-gray-400">฿{{ formatNumber(item.price) }} / {{ item.unit_code }}</span>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- รายการสินค้าย่อย (expandable) -->
                <div v-if="item.item_type === '3' && isExpanded(item.item_code)" class="ml-8 mt-2 space-y-2 border-l-2 border-primary-200 pl-4 mb-4">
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
        </div>

        <!-- Pagination -->
        <div v-if="items.length > 0 && totalPages > 1" class="flex justify-center items-center gap-2 py-4">
            <!-- ปุ่มหน้าแรก -->
            <Button icon="pi pi-angle-double-left" text rounded :disabled="currentPage === 1 || isChangingPage" @click="emit('change-page', 1)" v-tooltip.top="'หน้าแรก'" />
            <!-- ปุ่มก่อนหน้า -->
            <Button icon="pi pi-angle-left" text rounded :disabled="currentPage === 1 || isChangingPage" @click="emit('change-page', currentPage - 1)" v-tooltip.top="'ก่อนหน้า'" />

            <!-- หมายเลขหน้า -->
            <div class="flex items-center gap-1">
                <template v-for="page in paginationPages" :key="page">
                    <span v-if="page === '...'" class="px-2 text-gray-400">...</span>
                    <Button
                        v-else
                        :label="page.toString()"
                        :text="page !== currentPage"
                        :outlined="page === currentPage"
                        rounded
                        size="small"
                        :disabled="isChangingPage"
                        :class="{ 'font-bold': page === currentPage }"
                        @click="emit('change-page', page)"
                    />
                </template>
            </div>

            <!-- ปุ่มถัดไป -->
            <Button icon="pi pi-angle-right" text rounded :disabled="currentPage === totalPages || isChangingPage" @click="emit('change-page', currentPage + 1)" v-tooltip.top="'ถัดไป'" />
            <!-- ปุ่มหน้าสุดท้าย -->
            <Button icon="pi pi-angle-double-right" text rounded :disabled="currentPage === totalPages || isChangingPage" @click="emit('change-page', totalPages)" v-tooltip.top="'หน้าสุดท้าย'" />
        </div>

        <!-- Loading overlay when changing page -->
        <div v-if="isChangingPage" class="flex justify-center py-4">
            <i class="pi pi-spin pi-spinner text-2xl text-primary-500"></i>
        </div>

        <!-- Actions -->
        <div class="flex justify-between items-center py-4 border-t border-gray-100 dark:border-gray-700">
            <Button icon="pi pi-trash" label="ล้างตะกร้า" severity="secondary" text @click="confirmClearCart" />

            <div class="flex flex-col items-end">
                <div class="text-sm text-gray-500 dark:text-gray-400 mb-1">
                    {{ totalItems }} สินค้าในตะกร้า
                    <span v-if="totalCartCount > 0 && totalPages > 1">(หน้า {{ currentPage }} / {{ totalPages }})</span>
                </div>
                <div class="text-xl font-bold">รวม: ฿{{ formatNumber(totalAmount) }}</div>
            </div>
        </div>

        <!-- Footer -->
        <div class="flex justify-between mt-4">
            <Button label="เลือกซื้อสินค้าต่อ" icon="pi pi-arrow-left" outlined @click="emit('go-to-shop')" />
            <Button label="ดำเนินการต่อ" icon="pi pi-arrow-right" iconPos="right" @click="proceedToCheckout" :loading="isValidatingStock" :disabled="isValidatingStock" />
        </div>

        <!-- Dialog แสดงปัญหา Stock -->
        <Dialog v-model:visible="showStockIssuesDialog" :modal="true" header="พบปัญหาสต็อกสินค้า" :style="{ width: '90%', maxWidth: '500px' }" :closable="true">
            <div class="flex items-start mb-4">
                <i class="pi pi-exclamation-triangle text-orange-500 mr-3" style="font-size: 1.5rem"></i>
                <p class="m-0">สินค้าบางรายการมีปัญหาเกี่ยวกับสต็อก กรุณาตรวจสอบและปรับจำนวนก่อนดำเนินการต่อ</p>
            </div>

            <div class="max-h-64 overflow-y-auto">
                <div v-for="issue in stockIssues" :key="issue.item_code" class="flex items-center gap-3 p-3 mb-2 rounded-lg" :class="issue.issue_type === 'out_of_stock' ? 'bg-red-50 dark:bg-red-900/20' : 'bg-orange-50 dark:bg-orange-900/20'">
                    <div class="w-12 h-12 flex-shrink-0 rounded overflow-hidden border border-gray-200 dark:border-gray-700">
                        <img :src="getProductImage(issue.item_code)" :alt="issue.item_code" class="w-full h-full object-contain" @error="handleImageError" />
                    </div>
                    <div class="flex-grow min-w-0">
                        <div class="font-medium truncate">{{ issue.item_name }}</div>
                        <div class="text-sm text-gray-500">{{ issue.item_code }}</div>
                        <div class="text-sm mt-1" :class="issue.issue_type === 'out_of_stock' ? 'text-red-600' : 'text-orange-600'">
                            <span v-if="issue.issue_type === 'out_of_stock'"> <i class="pi pi-times-circle mr-1"></i> สินค้าหมด </span>
                            <span v-else>
                                <i class="pi pi-exclamation-triangle mr-1"></i>
                                ในตะกร้า {{ issue.qty_in_cart }} ชิ้น / คงเหลือ {{ issue.balance_qty }} ชิ้น
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            <template #footer>
                <Button label="ตกลง" icon="pi pi-check" @click="closeStockIssuesDialog" autofocus />
            </template>
        </Dialog>
    </div>
</template>

import axios from 'axios';

const apiClient = axios.create({
    baseURL: import.meta.env.VITE_APP_API,
    headers: {
        'Content-Type': 'application/json'
    },
    // Add timeout and retry configuration
    timeout: 300000 // 30 seconds timeout
});

class CartService {
    // เพิ่มสินค้าลงตะกร้า
    async addItemToCart(cartItems) {
        return apiClient.post('service/wawashopservice/additemtocart', cartItems);
    } // ดึงรายการสินค้าในตะกร้า (รองรับ pagination และ search)
    async getCartItems(custCode, page = 1, pageSize = 50, search = '') {
        const params = {
            cust_code: custCode,
            page: page,
            page_size: pageSize
        };

        // เพิ่ม search param ถ้ามีค่า
        if (search && search.trim()) {
            params.search = search.trim();
        }

        return apiClient.get('service/wawashopservice/getcartitemlist', { params });
    }

    // ดึงสินค้าในตะกร้าทั้งหมด (รวม pagination อัตโนมัติ)
    async getAllCartItems(custCode, pageSize = 50) {
        let allItems = [];
        let page = 1;
        let hasNext = true;
        let totalCount = 0;

        while (hasNext) {
            const response = await this.getCartItems(custCode, page, pageSize);
            if (response?.data?.success && response.data.data) {
                allItems = allItems.concat(response.data.data);
                hasNext = response.data.has_next;
                totalCount = response.data.total_count;
                page++;
            } else {
                hasNext = false;
            }
        }

        return {
            data: {
                success: true,
                total_count: totalCount,
                data: allItems
            }
        };
    }

    // ลบสินค้าออกจากตะกร้า
    async removeItemFromCart(custCode, itemCode, unitCode) {
        return apiClient.post('service/wawashopservice/removeitemfromcart', {
            cust_code: custCode,
            item_code: itemCode,
            unit_code: unitCode
        });
    }

    // ลบสินค้าออกจากตะกร้า (ใหม่)
    async deleteItem(guidCode, custCode) {
        return apiClient.get('service/wawashopservice/deleteItem', {
            params: {
                guid_code: guidCode,
                cust_code: custCode
            }
        });
    }

    // ล้างตะกร้าทั้งหมด
    async deleteAllItems(custCode) {
        return apiClient.get('service/wawashopservice/deleteAllItems', {
            params: {
                cust_code: custCode
            }
        });
    } // อัปเดตจำนวนสินค้าในตะกร้า (ใช้ endpoint เดียวกับ addItemToCart)
    async updateCartItemQuantity(cartItems) {
        // ใช้ endpoint เดียวกับการเพิ่มสินค้า
        return apiClient.post('service/wawashopservice/additemtocart', cartItems);
    }

    // ดึงข้อมูล balance_qty ของสินค้าในตะกร้า (lazy load stock)
    async getCartItemStock(items) {
        return apiClient.post('service/wawashopservice/getcartitemstock', { items });
    }

    // ดึงข้อมูลสินค้าในตะกร้า (รองรับ pagination) - ไม่มีราคา
    async getCartOrder(custCode, page = 1, pageSize = 20) {
        return apiClient.get('service/wawashopservice/getcartorder', {
            params: {
                cust_code: custCode,
                page: page,
                page_size: pageSize
            }
        });
    }

    // ดึงราคายืนยัน (price_confirm) สำหรับรายการสินค้า
    async getCartOrderPrice(custCode, items) {
        return apiClient.post('service/wawashopservice/getcartorderprice', {
            cust_code: custCode,
            items: items.map((item) => ({
                item_code: item.item_code,
                unit_code: item.unit_code,
                qty: item.qty,
                item_type: item.item_type || '1'
            }))
        });
    }

    // ดึงข้อมูลสินค้าในตะกร้าพร้อมราคายืนยันทั้งหมด (รวม pagination อัตโนมัติ)
    async getAllCartOrders(custCode, pageSize = 20) {
        let allItems = [];
        let page = 1;
        let hasNext = true;

        while (hasNext) {
            const response = await this.getCartOrder(custCode, page, pageSize);
            if (response?.data?.success && response.data.data) {
                let items = response.data.data;

                // ดึงราคายืนยันสำหรับรายการในหน้านี้
                if (items.length > 0) {
                    try {
                        const priceResponse = await this.getCartOrderPrice(custCode, items);
                        if (priceResponse?.data?.success && priceResponse.data.data) {
                            const priceMap = new Map();
                            priceResponse.data.data.forEach((p) => {
                                const key = `${p.item_code}-${p.unit_code}`;
                                priceMap.set(key, p.price_confirm);
                            });

                            items = items.map((item) => {
                                const key = `${item.item_code}-${item.unit_code}`;
                                return {
                                    ...item,
                                    price_confirm: priceMap.get(key) ?? item.price
                                };
                            });
                        }
                    } catch (priceError) {
                        console.error('Error fetching price_confirm:', priceError);
                    }
                }

                allItems = allItems.concat(items);
                hasNext = page * pageSize < response.data.total_count;
                page++;
            } else {
                hasNext = false;
            }
        }

        return {
            data: {
                success: true,
                total_count: allItems.length,
                data: allItems
            }
        };
    }

    // ดึงยอดรวมราคาและจำนวนสินค้าในตะกร้า (สำหรับ pagination)
    async getCartSummary(custCode) {
        return apiClient.get('service/wawashopservice/getCartSummary', {
            params: {
                cust_code: custCode
            }
        });
    }

    // ดึงยอดรวมสุดท้าย (ราคายืนยัน) สำหรับหน้าสรุปรายการสั่งซื้อ
    async getCartFinalSummary(custCode) {
        return apiClient.get('service/wawashopservice/getcartfinalsummary', {
            params: {
                cust_code: custCode
            }
        });
    }

    // ตรวจสอบ stock ของสินค้าในตะกร้าทั้งหมด
    async validateCartStock(custCode) {
        return apiClient.get('service/wawashopservice/validatecartstock', {
            params: {
                cust_code: custCode
            }
        });
    }

    // ดึงข้อมูลเครดิตลูกค้า
    async getCustomerCredit(custCode) {
        return apiClient.get('service/wawashopservice/getCustomerCredit', {
            params: {
                cust_code: custCode
            }
        });
    }

    // สั่งซื้อสินค้า
    async sendOrder(orderData) {
        //console.log('CartService sending order data:', JSON.stringify(orderData, null, 2));
        return apiClient.post('service/wawashopservice/sendorder', orderData);
    }

    async cancelOrder(orderData) {
        return apiClient.post('service/wawashopservice/cancelOrder', orderData);
    }
}

export default new CartService();

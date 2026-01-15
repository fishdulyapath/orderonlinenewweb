import axios from 'axios';

const apiClient = axios.create({
    baseURL: import.meta.env.VITE_APP_API,
    headers: {
        'Content-Type': 'application/json'
    }
});

class OrderHistoryService {
    // ดึงประวัติการสั่งซื้อตาม customer code
    async getOrderHistory(custCode, status = '') {
        return apiClient.get('service/wawashopservice/getOrderHistory', {
            params: {
                cust_code: custCode,
                status: status
            }
        });
    }

    // ดึงส่วนหัวของคำสั่งซื้อ (Header)
    async getOrderHeader(custCode, docNo) {
        return apiClient.get('service/wawashopservice/getOrderHeader', {
            params: {
                cust_code: custCode,
                doc_no: docNo
            }
        });
    }

    // ดึงรายการสินค้าในคำสั่งซื้อ (พร้อม pagination และ search)
    async getOrderDetail(custCode, docNo, page = 1, pageSize = 20, search = '') {
        const params = {
            cust_code: custCode,
            doc_no: docNo,
            page: page,
            page_size: pageSize
        };

        if (search && search.trim()) {
            params.q = search.trim();
        }

        return apiClient.get('service/wawashopservice/getOrderDetail', {
            params
        });
    }

    // ดึงรายการสินค้าทั้งหมด (รวม pagination อัตโนมัติ)
    async getAllOrderDetails(custCode, docNo, pageSize = 20) {
        let allItems = [];
        let page = 1;
        let hasMore = true;

        while (hasMore) {
            const response = await this.getOrderDetail(custCode, docNo, page, pageSize);
            if (response?.data?.success && response.data.data?.items) {
                allItems = allItems.concat(response.data.data.items);
                const paging = response.data.paging;
                hasMore = page < paging.total_pages;
                page++;
            } else {
                hasMore = false;
            }
        }

        return allItems;
    }

    // ชำระเงินผ่าน QR Promptpay
    async payOrder(paymentData) {
        return apiClient.post('service/wawashopservice/pay', paymentData);
    }
}

export default new OrderHistoryService();
